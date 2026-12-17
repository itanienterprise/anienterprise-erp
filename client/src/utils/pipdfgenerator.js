import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { appendBankApplicationPage } from './islbankApplicationGenerator';
import { openPdfDocument } from './pdfPreviewHelper';

// Helper function to convert number to words for USD
const numberToWordsUSD = (amount) => {
    const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
    const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const convertChunk = (num) => {
        let chunkStr = '';
        if (num >= 100) {
            chunkStr += units[Math.floor(num / 100)] + ' Hundred ';
            num %= 100;
        }
        if (num >= 10 && num <= 19) {
            chunkStr += teens[num - 10] + ' ';
        } else {
            if (num >= 20) {
                chunkStr += tens[Math.floor(num / 10)] + ' ';
                num %= 10;
            }
            if (num > 0) {
                chunkStr += units[num] + ' ';
            }
        }
        return chunkStr;
    };

    if (amount === 0) return 'Zero.';

    const parts = amount.toFixed(2).split('.');
    let dollar = parseInt(parts[0]);
    let cents = parseInt(parts[1]);

    let words = '';

    if (dollar === 0) {
        words = 'Zero ';
    } else {
        let tw = '';
        if (dollar >= 10000000) { tw += convertChunk(Math.floor(dollar / 10000000)) + 'Crore '; dollar %= 10000000; }
        if (dollar >= 100000) { tw += convertChunk(Math.floor(dollar / 100000)) + 'Lakh '; dollar %= 100000; }
        if (dollar >= 1000) { tw += convertChunk(Math.floor(dollar / 1000)) + 'Thousand '; dollar %= 1000; }
        if (dollar > 0) { tw += convertChunk(dollar); }
        words = tw;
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

const normalizeProductName = (name) => String(name || '').trim().toLowerCase();

export const mergeRevisionIndHsCode = (revProducts, mainRecord, masterProducts = []) => {
    if (!Array.isArray(revProducts)) return [];
    const mainProducts = Array.isArray(mainRecord?.productsList) ? mainRecord.productsList : [];

    return revProducts.map((prod, idx) => {
        const prodNameNorm = normalizeProductName(prod?.productName);

        let mainProd = null;
        if (mainProducts[idx] && (!prodNameNorm || normalizeProductName(mainProducts[idx].productName) === prodNameNorm)) {
            mainProd = mainProducts[idx];
        } else if (prodNameNorm) {
            mainProd = mainProducts.find(mp => normalizeProductName(mp?.productName) === prodNameNorm) || null;
        }

        let showIndHsCode;
        if (mainProd && typeof mainProd.showIndHsCode === 'boolean') {
            showIndHsCode = mainProd.showIndHsCode;
        } else if (typeof prod?.showIndHsCode === 'boolean') {
            showIndHsCode = prod.showIndHsCode;
        } else {
            showIndHsCode = mainRecord?.showIndHsCode === true;
        }

        let hsCodeInd = mainProd?.hsCodeInd || prod?.hsCodeInd || (revProducts.length === 1 ? mainRecord?.hsCodeInd : '') || '';
        if (!hsCodeInd && prodNameNorm && Array.isArray(masterProducts) && masterProducts.length > 0) {
            const matchedMaster = masterProducts.find(p =>
                normalizeProductName(p?.ipName) === prodNameNorm ||
                normalizeProductName(p?.name) === prodNameNorm
            );
            if (matchedMaster?.hsCodeInd) {
                hsCodeInd = matchedMaster.hsCodeInd;
            }
        }

        return {
            ...prod,
            hsCodeInd,
            showIndHsCode
        };
    });
};

export const generatePIPDF = (record) => {
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 10;
    const contentWidth = pageWidth - (2 * margin);

    doc.setFont("helvetica", "normal");

    const selectedCerts = (record.certification || '').split(',').map(s => s.trim()).filter(Boolean);
    const showPacking = selectedCerts.some(c => c.toLowerCase().includes('packing'));

    // Helper function for date formatting
    const formatDate = (dateStr) => {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    };

    // Draw Main Border
    doc.setDrawColor(0);
    doc.setLineWidth(0.1);
    doc.rect(margin, margin, contentWidth, pageHeight - (2 * margin));

    const productsList = record.productsList && record.productsList.length > 0
        ? record.productsList
        : [{
            productName: record.productName || '',
            hsCode: record.hsCode || '',
            hsCodeInd: record.hsCodeInd || '',
            showIndHsCode: record.showIndHsCode === true,
            quantity: record.quantity || '',
            rate: record.rate || '',
            amount: record.amount || '',
            freight: record.freight || '',
            totalFreight: record.totalFreight || ''
        }];

    const isMultiProduct = productsList.length > 1;

    // --- Revised Check ---
    const rawPiNumber = String(record.piNumber || '');
    const isRevised = rawPiNumber.toUpperCase().includes('(REVISED)') ||
        Boolean(record.isRevised) ||
        Boolean(record._isRevisedRequested) ||
        (record.revisionNo && record.revisionNo !== 'Original PI') ||
        Boolean(record.isRevisedOption);

    // --- Header ---
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text(isRevised ? "REVISED PROFORMA INVOICE" : "PROFORMA INVOICE", pageWidth / 2, margin + 7, { align: 'center' });
    doc.line(margin, margin + 10, pageWidth - margin, margin + 10);

    // --- Grid Layout ---
    const leftColWidth = contentWidth * 0.55;
    const rightColWidth = contentWidth - leftColWidth;
    const midX = margin + leftColWidth;

    // Row 1: Exporter vs PI Info
    let y = margin + 10;
    let row1Height = 38; // Reduced from 45
    doc.rect(margin, y, leftColWidth, row1Height); // Exporter
    doc.rect(midX, y, rightColWidth, row1Height); // PI Details

    // Exporter Content
    doc.setFontSize(12); // Increased to 12
    doc.setFont("helvetica", "bold"); // Changed to bold
    doc.text("Exporter", margin + leftColWidth / 2, y + 6, { align: 'center' });

    // Draw manual underline for "Exporter"
    const exporterLabelWidth = doc.getTextWidth("Exporter");
    const labelX = margin + (leftColWidth / 2) - (exporterLabelWidth / 2);
    doc.line(labelX, y + 7, labelX + exporterLabelWidth, y + 7);

    const exporterName = String(record.exporterName || '').trim();
    const maxExpNameWidth = leftColWidth - 8;
    const expNameFontSize = fitFontSizeOneLine(doc, exporterName, maxExpNameWidth, 14, 7.5, 'bold');
    doc.setFontSize(expNameFontSize);
    doc.setFont("helvetica", "bold");
    const nameLines = doc.splitTextToSize(exporterName, maxExpNameWidth);
    const expNameY = y + 13;
    doc.text(nameLines, margin + leftColWidth / 2, expNameY, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    let exporterInfo = record.exporterAddress || '';
    const exporterPhone = record.exporterContact || '';
    const exporterEmail = record.exporterEmail || '';
    if (exporterPhone) {
        exporterInfo = exporterInfo.trim() + `\nPhone: ${exporterPhone}`;
    }
    if (exporterEmail) {
        exporterInfo = exporterInfo.trim() + `\nEmail: ${exporterEmail}`;
    }

    // Render exporter address: each logical line (split by \n) is compressed
    // via charSpace to fit in one column-width if needed.
    const exporterColWidth = leftColWidth - 10;
    const exporterRawLines = exporterInfo.trim().split('\n');
    const exporterCenterX = margin + leftColWidth / 2;
    let expLineY = (nameLines.length > 1)
        ? Math.max(y + 19, expNameY + (nameLines.length * (expNameFontSize * 0.35 + 1.2)))
        : y + 19;
    const expLineH = 4;
    exporterRawLines.forEach(rawLine => {
        const trimmed = rawLine.trim();
        if (!trimmed) { expLineY += expLineH; return; }
        const w = doc.getTextWidth(trimmed);
        if (w > exporterColWidth) {
            const cs = (exporterColWidth - w) / (trimmed.length - 1);
            doc.text(trimmed, exporterCenterX, expLineY, { align: 'center', charSpace: cs });
        } else {
            doc.text(trimmed, exporterCenterX, expLineY, { align: 'center' });
        }
        expLineY += expLineH;
    });

    // PI Info Content
    const cleanPiNumber = rawPiNumber.replace(/\(REVISED\)/gi, '').trim();
    const piList = (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0)
        ? record.piNumbers.map(s => String(s).replace('(REVISED)', '').trim()).filter(Boolean)
        : cleanPiNumber.split(',').map(s => s.trim()).filter(Boolean);
    const displayPis = piList.length > 0 ? piList : (cleanPiNumber ? [cleanPiNumber] : ['']);

    const hasMultiPi = displayPis.length > 1;
    const piStartY = hasMultiPi ? (displayPis.length > 2 ? (y + 4) : (y + 4.5)) : (y + 5);
    const piLineSpacing = displayPis.length > 2 ? 3.3 : 3.8;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text("Proforma Invoice No:", midX + 2, piStartY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    displayPis.forEach((piStr, idx) => {
        const currentY = piStartY + (idx * piLineSpacing);
        doc.text(piStr, midX + 28, currentY);
    });

    let afterPiY = piStartY + ((displayPis.length - 1) * piLineSpacing);

    if (isRevised) {
        afterPiY += (hasMultiPi ? 3.2 : 4);
        const lastPi = displayPis[displayPis.length - 1];
        const piWidth = doc.getTextWidth(lastPi);
        const centerX = midX + 28 + (piWidth / 2);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7);
        doc.setTextColor(220, 38, 38);
        doc.text("(REVISED)", centerX, afterPiY, { align: 'center' });
        doc.setTextColor(0, 0, 0);
    }

    // Align Date label and value together at the right
    const dateVal = formatDate(record.date) || '';
    const dateLabel = "Date: ";

    // Calculate widths with correct fonts
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const dateLabelWidth = doc.getTextWidth(dateLabel);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const dateValWidth = doc.getTextWidth(dateVal);

    // Draw label
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text(dateLabel, midX + rightColWidth - dateValWidth - dateLabelWidth - 2, piStartY);

    // Draw value
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(dateVal, midX + rightColWidth - 2, piStartY, { align: 'right' });

    const validityY = hasMultiPi
        ? Math.max(afterPiY + 3.8, isRevised ? y + 14.5 : y + 13)
        : (isRevised ? (y + 13) : (y + 9));

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text("Proforma Invoice Validity:", midX + 2, validityY);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(formatDate(record.validityDate) || '', midX + rightColWidth - 2, validityY, { align: 'right' });

    doc.line(midX, y + 18, pageWidth - margin, y + 18);

    const buyerOrderRaw = String(record.buyerOrderNo || '').trim();
    const fallbackDateStr = formatDate(record.buyerOrderDate) || '';
    const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);

    if (parsedBO && (parsedBO.prefixTitle || parsedBO.validityNote)) {
        // Multi-line structured Master Proforma / Order format
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text("Buyers Order No. & Date:", midX + 2, y + 21.2);

        if (parsedBO.prefixTitle) {
            const prefixFs = fitFontSizeOneLine(doc, parsedBO.prefixTitle, rightColWidth - 4, 9, 6.5, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(prefixFs);
            doc.text(parsedBO.prefixTitle, midX + 2, y + 24.3);
        }

        const line3Y = parsedBO.prefixTitle ? (y + 27.5) : (y + 25.5);

        // Right side Date
        let dateWidth = 0;
        if (parsedBO.datePart) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(9.5);
            dateWidth = doc.getTextWidth(parsedBO.datePart);
            doc.text(parsedBO.datePart, midX + rightColWidth - 2, line3Y, { align: 'right' });
        }

        // Left side Order No
        if (parsedBO.orderNoPart) {
            const maxOrderNoWidth = Math.max(20, rightColWidth - 4 - (dateWidth > 0 ? (dateWidth + 4) : 0));
            const orderNoFs = fitFontSizeOneLine(doc, parsedBO.orderNoPart, maxOrderNoWidth, 9.5, 6, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(orderNoFs);
            doc.text(parsedBO.orderNoPart, midX + 2, line3Y);
        }

        // Validity Note
        if (parsedBO.validityNote) {
            const line4Y = parsedBO.prefixTitle ? (y + 30.3) : (y + 29);
            const validityFs = fitFontSizeOneLine(doc, parsedBO.validityNote, rightColWidth - 4, 7.2, 5.5, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(validityFs);
            doc.text(parsedBO.validityNote, midX + 2, line4Y);
        }
    } else {
        // Standard / Plain Order format
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text("Buyers Order No. & Date:", midX + 2, y + 23);

        const orderText = parsedBO ? parsedBO.orderNoPart : buyerOrderRaw;
        const dateText = parsedBO ? parsedBO.datePart : '';

        let dateWidth = 0;
        if (dateText) {
            doc.setFont("helvetica", "bold");
            doc.setFontSize(9);
            dateWidth = doc.getTextWidth(dateText);
            doc.text(dateText, midX + rightColWidth - 2, y + 27.5, { align: 'right' });
        }

        if (orderText) {
            const maxW = Math.max(20, rightColWidth - 4 - (dateWidth > 0 ? (dateWidth + 4) : 0));
            const fs = fitFontSizeOneLine(doc, orderText, maxW, 10, 6, 'bold');
            doc.setFont("helvetica", "bold");
            doc.setFontSize(fs);
            doc.text(orderText, midX + 2, y + 27.5);
        }
    }

    doc.line(midX, y + 31, pageWidth - margin, y + 31);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    if (record.otherReferences) {
        doc.text("Other References:", midX + 2, y + 35);
        const oRefLabelW = doc.getTextWidth("Other References:") + 2;
        const oRefMaxW = rightColWidth - 4 - oRefLabelW;
        const oRefFs = fitFontSizeOneLine(doc, record.otherReferences, oRefMaxW, 8.5, 6, 'bold');
        doc.setFont("helvetica", "bold");
        doc.setFontSize(oRefFs);
        doc.text(record.otherReferences, midX + 2 + oRefLabelW, y + 35);
    } else {
        doc.text("Other References", midX + 2, y + 35);
    }

    // Row 2: Importer vs Shipping Info (Stacked Left)
    y += row1Height;
    const showSafta = record.certification && record.certification.toLowerCase().includes('safta');
    let termsText = record.termsDeliveryPayment || '';
    if (!showPacking) {
        termsText = termsText.split('\n')
            .filter(line => !line.trim().toLowerCase().startsWith('packing:'))
            .join('\n');
    } else {
        let hasPackingLine = false;
        termsText = termsText.split('\n')
            .map(line => {
                if (line.trim().toLowerCase().startsWith('packing:')) {
                    hasPackingLine = true;
                    return `Packing: Export Standard`;
                }
                return line;
            })
            .join('\n');
        if (!hasPackingLine) {
            termsText += `\nPacking: Export Standard`;
        }
    }
    // Split at AGAINST so the delivery clause always occupies exactly one line
    // (compressed via charSpace if needed) and the rest wraps normally below.
    const termsTextFormatted = termsText.replace(/ ?\n(?!Packing:)/g, ' ');
    const termsMaxWidth = rightColWidth - 5;
    const againstIdxT = termsTextFormatted.toUpperCase().indexOf('AGAINST');
    let deliveryClause = '';
    let deliveryCharSpace = 0;
    let restTermsLines = [];
    let termsRefLinesInRow2;
    if (againstIdxT !== -1) {
        deliveryClause = termsTextFormatted.substring(0, againstIdxT + 7).trim();
        const restText = termsTextFormatted.substring(againstIdxT + 7).trimStart();
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        const dw = doc.getTextWidth(deliveryClause);
        if (dw > termsMaxWidth) {
            deliveryCharSpace = (termsMaxWidth - dw) / (deliveryClause.length - 1);
        }
        restTermsLines = restText ? doc.splitTextToSize(restText, termsMaxWidth) : [];
        termsRefLinesInRow2 = [deliveryClause, ...restTermsLines];
    } else {
        termsRefLinesInRow2 = doc.splitTextToSize(termsTextFormatted, termsMaxWidth);
    }
    const termsHeight = termsRefLinesInRow2.length * 4;
    const saftaHeight = showSafta ? 12 : 0;
    let row2Height = Math.max(58, 24 + termsHeight + saftaHeight);
    doc.rect(margin, y, leftColWidth, row2Height); // Full Stack
    doc.rect(midX, y, rightColWidth, row2Height); // Right area

    // Importer Section (Left)
    doc.setFontSize(12); // Increased to 12
    doc.setFont("helvetica", "bold"); // Changed to bold
    doc.text("Importer", margin + leftColWidth / 2, y + 5, { align: 'center' });

    // Draw manual underline for "Importer"
    const importerLabelWidth = doc.getTextWidth("Importer");
    const impLabelX = margin + (leftColWidth / 2) - (importerLabelWidth / 2);
    doc.line(impLabelX, y + 6, impLabelX + importerLabelWidth, y + 6);

    const partyName = String(record.partyName || '').trim();
    const maxImpNameWidth = leftColWidth - 8;
    const impNameFontSize = fitFontSizeOneLine(doc, partyName, maxImpNameWidth, 14, 7.5, 'bold');
    doc.setFontSize(impNameFontSize);
    doc.setFont("helvetica", "bold");
    const partyNameLines = doc.splitTextToSize(partyName, maxImpNameWidth);
    const impNameY = y + 11.5;
    doc.text(partyNameLines, margin + leftColWidth / 2, impNameY, { align: 'center' });

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    let importerInfo = record.partyAddress || '';
    importerInfo = importerInfo.trim();
    const phone = record.partyContact || '';
    const email = record.partyEmail || '';
    if (phone) {
        importerInfo = importerInfo + `\nPhone: ${phone}`;
    }
    if (email) {
        importerInfo = importerInfo + `\nEmail: ${email}`;
    }

    const partyLines = doc.splitTextToSize(importerInfo.trim(), leftColWidth - 10);
    const impAddressY = (partyNameLines.length > 1)
        ? Math.max(y + 17, impNameY + (partyNameLines.length * (impNameFontSize * 0.35 + 1.2)))
        : y + 17;
    doc.text(partyLines, margin + leftColWidth / 2, impAddressY, { align: 'center' });

    // Shipping Section 1 (Compact)
    doc.line(margin, y + 29, margin + leftColWidth, y + 29);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Pre-Carriage by", margin + leftColWidth / 4, y + 32.5, { align: 'center' });
    doc.text("Place of Receipt by Pre-Carrier", margin + (3 * leftColWidth / 4), y + 32.5, { align: 'center' });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(record.preCarriageBy || '', margin + leftColWidth / 4, y + 37, { align: 'center' });
    doc.text(record.placeOfReceipt || record.placeOfReceiptByPreCarrier || '', margin + (3 * leftColWidth / 4), y + 37, { align: 'center' });

    // Shipping Section 2 (Compact)
    doc.line(margin, y + 38, margin + leftColWidth, y + 38);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Vessel/Flight No.", margin + leftColWidth / 4, y + 41.5, { align: 'center' });
    doc.text("Port of Loading", margin + (3 * leftColWidth / 4), y + 41.5, { align: 'center' });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(record.vesselFlightNo || '', margin + leftColWidth / 4, y + 46, { align: 'center' });
    doc.text(record.portOfLoading || 'ANY PLACE OF INDIA', margin + (3 * leftColWidth / 4), y + 46, { align: 'center' });

    // Shipping Section 3 (Compact)
    doc.line(margin, y + 47, margin + leftColWidth, y + 47);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Port of Discharge", margin + leftColWidth / 4, y + 50.5, { align: 'center' });
    doc.text("Final Destination", margin + (3 * leftColWidth / 4), y + 50.5, { align: 'center' });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(record.portOfDischarge || record.port || 'HILI', margin + leftColWidth / 4, y + 55, { align: 'center' });
    doc.text(record.finalDestination || 'BANGLADESH', margin + (3 * leftColWidth / 4), y + 55, { align: 'center' });
    doc.line(margin + (leftColWidth / 2), y + 29, margin + (leftColWidth / 2), y + row2Height);

    // Right Column Row 2 (Top Half): Buyer & Country Side-by-Side
    const subColWidthVal = rightColWidth / 2;

    if (isMultiProduct) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text("Country of Origin", midX + 2, y + 3);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.text((record.countryOrigin || 'INDIA').toUpperCase(), midX + 2, y + 7);
    } else {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text("Buyer (if other than Consignee)", midX + 2, y + 3);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        const buyerLinesVal = doc.splitTextToSize(record.buyerName || '', subColWidthVal - 5);
        doc.text(buyerLinesVal, midX + 2, y + 7);
    }

    doc.line(midX + subColWidthVal, y, midX + subColWidthVal, y + 10); // Vertical divider for Buyer/Country

    const showCountryOfOrigin = selectedCerts.some(c => c.toLowerCase().includes('country of origin'));
    // Reuse selectedCerts defined at function top
    const otherCerts = selectedCerts.filter(c => {
        const lower = c.toLowerCase();
        return !lower.includes('country of origin') &&
            !lower.includes('safta') &&
            !lower.includes('packing') &&
            !(lower.includes('value') && lower.includes('quantity'));
    });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("Final Destination", midX + subColWidthVal + 2, y + 3);
    if (otherCerts.length > 0) {
        doc.text("Certification", midX + subColWidthVal + 2, y + 10);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(record.countryFinalDest || 'BANGLADESH', midX + subColWidthVal + 2, y + 7);
    if (otherCerts.length > 0) {
        doc.text(otherCerts.join(', '), midX + subColWidthVal + 2, y + 14);
    }

    doc.line(midX, y + 10, pageWidth - margin, y + 10);

    // Terms of Delivery and Payment (Compact)
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("Terms of Delivery and Payment", midX + 2, y + 14);
    doc.setFontSize(9);
    if (deliveryClause) {
        doc.text(deliveryClause, midX + 2, y + 20, { charSpace: deliveryCharSpace });
        restTermsLines.forEach((line, idx) => {
            doc.text(line, midX + 2, y + 20 + ((idx + 1) * 4));
        });
    } else {
        doc.text(termsRefLinesInRow2, midX + 2, y + 20);
    }

    if (showSafta) {
        const saftaY = y + 20 + termsHeight + 4;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.text("THE CERTIFICATE OF ORIGIN UNDER SAFTA", midX + rightColWidth / 2, saftaY, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.text("(South Asian Free Trade Area)", midX + rightColWidth / 2, saftaY + 4, { align: 'center' });
    }

    y += row2Height;

    // --- Table Section ---

    const tableBody = [];
    const firstRowIndexForProduct = [];
    const freightRowIndices = [];

    const showValQty = selectedCerts.some(c => {
        const lower = c.toLowerCase();
        return lower.includes('value') && lower.includes('quantity');
    });
    // Reuse showPacking defined at function top

    // Default description template (used when descriptionGoods field is empty)
    const defaultDescLines = [
        "Insurance to be covered by the opener.",
        "Partial Bill & Partial Payment be allowed.",
        "Negotiation is unrestricted in any Bank in India.",
        "",
        "TRANSHIPMENT: ALLOWED",
        "PARTIAL SHIPMENT: ALLOWED"
    ].join("\n");

    const bankLine = `ADVISING BANK MUST BE THROUGH: ${record.indianBank || ''}`;
    let extraDescParts = [];
    if (showValQty) {
        extraDescParts.push("VALUE & QUANTITY \u00B1 10% ACCEPTABLE.");
    }
    extraDescParts.push(bankLine);
    if (showPacking) {
        extraDescParts.push("Export Standard Packing");
    }
    let mainDesc = (record.descriptionGoods || defaultDescLines).trim();
    if (!mainDesc.toUpperCase().includes("TRANSHIPMENT")) {
        mainDesc += (mainDesc ? "\n" : "") + "TRANSHIPMENT: ALLOWED";
    }
    if (!mainDesc.toUpperCase().includes("PARTIAL SHIPMENT")) {
        mainDesc += (mainDesc ? "\n" : "") + "PARTIAL SHIPMENT: ALLOWED";
    }
    const extraDescText = (extraDescParts.join("\n") + "\n" + mainDesc).trim();

    // Build the table body dynamically for each product
    productsList.forEach((prod, pIdx) => {
        const hasFreight = prod.freight && parseFloat(prod.freight) > 0;
        const isLastProduct = pIdx === productsList.length - 1;

        firstRowIndexForProduct.push(tableBody.length);

        // Reserve space for drawing product, HS code etc.
        const numProducts = productsList.length;
        let cellText = "\n\n\n\n";
        if (numProducts === 1 && showCountryOfOrigin) {
            cellText = "\n\n\n\n\n"; // Extra line for Country of Origin text
        }
        if (numProducts === 2) {
            cellText = (pIdx === 0 && showCountryOfOrigin) ? "\n\n\n\n" : "\n\n\n";
        } else if (numProducts >= 3) {
            cellText = (pIdx === 0 && showCountryOfOrigin) ? "\n\n\n" : "\n\n";
        }

        if (numProducts === 1) {
            const descSpacing = showSafta ? "\n\n\n\n\n\n" : "\n\n";
            cellText += descSpacing + extraDescText;
        }

        tableBody.push([
            {
                content: cellText,
                colSpan: 3,
                styles: {
                    halign: 'left',
                    fontStyle: 'normal',
                    fontSize: numProducts === 1 ? 8.5 : 10,
                    cellPadding: { top: 2, left: 1.5, right: 1.5, bottom: numProducts === 1 ? 22 : 2 }
                }
            },
            { content: '', styles: { halign: 'center', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'center', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'center', fontStyle: 'bold' } }
        ]);
    });

    // Description / advising bank row at the end of Style 1 table (only for multi-product)
    if (productsList.length > 1) {
        const descText = showSafta ? "\n\n\n" + extraDescText : extraDescText;
        const cellPaddingTop = showSafta ? 2 : 3;
        tableBody.push([
            {
                content: descText,
                colSpan: 3,
                styles: { halign: 'left', fontStyle: 'normal', cellPadding: { top: cellPaddingTop, left: 1.5, right: 1.5, bottom: 3 } }
            },
            { content: '', styles: { halign: 'center' } },
            { content: '', styles: { halign: 'center' } },
            { content: '', styles: { halign: 'center' } }
        ]);
    }

    autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        theme: 'grid',
        tableLineColor: [0, 0, 0],
        tableLineWidth: 0.1,
        styles: {
            fontSize: 8.5,
            cellPadding: 1.5,
            lineColor: [0, 0, 0],
            lineWidth: 0.1,
            valign: 'top',
            textColor: [0, 0, 0],
            font: 'helvetica'
        },
        headStyles: {
            fillColor: [255, 255, 255],
            textColor: [0, 0, 0],
            fontStyle: 'bold',
            halign: 'center',
            lineWidth: 0.1,
            cellPadding: 1
        },
        head: [
            ['Marks & No./\nContainer No.', 'No. & Kind\nof Package.', 'Description of Goods', 'Quantity\n(KG)', 'Rate\nPer KG\nUS $', 'Amount\nUS $']
        ],
        body: tableBody,
        columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 20 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 18, halign: 'right' },
            4: { cellWidth: 18, halign: 'right' },
            5: { cellWidth: 22, halign: 'right' },
        },
        didDrawCell: (data) => {
            if (data.section === 'body' && data.column.index === 0 && firstRowIndexForProduct.includes(data.row.index)) {
                const pIdx = firstRowIndexForProduct.indexOf(data.row.index);
                const prod = productsList[pIdx];
                const pName = (prod.productName || '').toUpperCase();
                const hsCodeLine = `H.S. CODE NO.${prod.hsCode || ''}`;

                const cellX = data.cell.x;
                const cellY = data.cell.y;
                const cellWidth = data.cell.width;
                const centerX = cellX + cellWidth / 2;
                const numProducts = productsList.length;
                let drawY = cellY + 11;
                let pNameSize = 16;
                let hsCodeSize = 10;
                let gap = 7;

                if (numProducts === 2) {
                    drawY = cellY + 6.5;
                    pNameSize = 12;
                    hsCodeSize = 8.5;
                    gap = 6;
                } else if (numProducts >= 3) {
                    drawY = cellY + 5;
                    pNameSize = 11;
                    hsCodeSize = 8;
                    gap = 4.8;
                }

                // Draw Country of Origin above product name for the 1st product if selected
                if (showCountryOfOrigin && pIdx === 0) {
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(9);
                    const originY = numProducts === 1 ? cellY + 5.5 : cellY + 5;
                    const originText = `COUNTRY OF ORIGIN OF GOODS: ${(record.countryOrigin || 'INDIA').toUpperCase()}`;
                    doc.text(originText, centerX, originY, { align: 'center' });

                    // Draw underline under Country of Origin
                    const oWidth = doc.getTextWidth(originText);
                    doc.setLineWidth(0.3);
                    doc.line(centerX - oWidth / 2, originY + 1.5, centerX + oWidth / 2, originY + 1.5);
                    doc.setLineWidth(0.1);

                    if (numProducts === 1) {
                        drawY = cellY + 13;
                        gap = 6;
                    } else if (numProducts === 2) {
                        drawY = cellY + 11;
                        gap = 5.5;
                    } else { // numProducts >= 3
                        drawY = cellY + 9.5;
                        gap = 4.8;
                    }
                }

                // 2. Product Name — dynamic bold, centered
                doc.setFont("helvetica", "bold");
                doc.setFontSize(pNameSize);
                doc.text(pName, centerX, drawY, { align: 'center' });

                // Add underline under product name
                const pWidth = doc.getTextWidth(pName);
                doc.setLineWidth(0.3);
                doc.line(centerX - pWidth / 2, drawY + 1.5, centerX + pWidth / 2, drawY + 1.5);
                doc.setLineWidth(0.1);

                drawY += gap;

                // 3. HS Code — dynamic bold, centered
                doc.setFont("helvetica", "bold");
                doc.setFontSize(hsCodeSize);
                const isIndHsEnabled = prod.showIndHsCode === true;
                if (prod.hsCodeInd && isIndHsEnabled) {
                    // Show both BD and IND HS codes
                    const bdHsLine = `H.S. CODE NO.${prod.hsCode || ''} (BD)`;
                    const indHsLine = `H.S. CODE NO.${prod.hsCodeInd} (IND)`;
                    doc.text(bdHsLine, centerX, drawY, { align: 'center' });
                    drawY += 4.5;
                    doc.text(indHsLine, centerX, drawY, { align: 'center' });
                } else {
                    doc.text(hsCodeLine, centerX, drawY, { align: 'center' });
                }

                if (showSafta && numProducts === 1) {
                    drawY += 6;
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.5);
                    doc.text("THE CERTIFICATE OF ORIGIN UNDER SAFTA", centerX, drawY, { align: 'center' });
                    drawY += 4.5;
                    doc.text("(South Asian Free Trade Area)", centerX, drawY, { align: 'center' });

                }

                // Reset
                doc.setFont("helvetica", "normal");
                doc.setFontSize(8.5);
            }

            const isDescRow = productsList.length > 1 && data.row.index === tableBody.length - 1;
            if (data.section === 'body' && data.column.index === 0 && isDescRow) {
                if (showSafta) {
                    const cellX = data.cell.x;
                    const cellY = data.cell.y;
                    const cellWidth = data.cell.width;
                    const centerX = cellX + cellWidth / 2;

                    let drawY = cellY + 5;
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.5);
                    doc.text("THE CERTIFICATE OF ORIGIN UNDER SAFTA", centerX, drawY, { align: 'center' });
                    drawY += 4.5;
                    doc.text("(South Asian Free Trade Area)", centerX, drawY, { align: 'center' });


                    // Reset
                    doc.setFont("helvetica", "normal");
                    doc.setFontSize(8.5);
                }
            }

            // Draw quantity, rate, amount values (FOB + Freight stacked in same cell)
            if (data.section === 'body' && (data.column.index === 3 || data.column.index === 4 || data.column.index === 5) && firstRowIndexForProduct.includes(data.row.index)) {
                const pIdxVal = firstRowIndexForProduct.indexOf(data.row.index);
                const prodVal = productsList[pIdxVal];
                const hasFreightVal = prodVal.freight && parseFloat(prodVal.freight) > 0;

                const cX = data.cell.x;
                const cY = data.cell.y;
                const cW = data.cell.width;
                const cCenterX = cX + cW / 2;
                const sepY = cY + 10;

                if (data.column.index === 3) {
                    // Quantity column
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.5);
                    const qtyText = prodVal.quantity ? parseFloat(prodVal.quantity).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '0';
                    doc.text(qtyText, cCenterX, cY + 5.5, { align: 'center' });

                    if (hasFreightVal) {
                        doc.setFont("helvetica", "bold");
                        doc.setFontSize(8.5);
                        doc.text('Freight', cCenterX, sepY + 5, { align: 'center' });
                    }
                } else if (data.column.index === 4) {
                    // Rate column - FOB Value label below rate
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.5);
                    const rateText = prodVal.rate ? parseFloat(prodVal.rate).toFixed(3) : '0.000';
                    doc.text(rateText, cCenterX, cY + 4.5, { align: 'center' });
                    doc.setFont("helvetica", "normal");
                    doc.setFontSize(6.5);
                    doc.text('FOB Value', cCenterX, cY + 8.5, { align: 'center' });

                    if (hasFreightVal) {
                        doc.setFont("helvetica", "bold");
                        doc.setFontSize(8.5);
                        doc.text(parseFloat(prodVal.freight).toFixed(3), cCenterX, sepY + 5, { align: 'center' });
                    }
                } else if (data.column.index === 5) {
                    // Amount column
                    doc.setFont("helvetica", "bold");
                    doc.setFontSize(8.5);
                    const amtText = prodVal.amount ? parseFloat(prodVal.amount).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '0.00';
                    doc.text(amtText, cCenterX, cY + 5.5, { align: 'center' });

                    if (hasFreightVal) {
                        doc.setFont("helvetica", "bold");
                        doc.setFontSize(8.5);
                        const freightAmtText = prodVal.totalFreight ? parseFloat(prodVal.totalFreight).toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '0.00';
                        doc.text(freightAmtText, cCenterX, sepY + 5, { align: 'center' });
                    }
                }

                // Reset font
                doc.setFont("helvetica", "normal");
                doc.setFontSize(8.5);
            }
        },
        didDrawPage: (data) => {
            y = data.cursor.y;
        }
    });
    y = doc.lastAutoTable.finalY;

    // Total Row & Amount in Words (Same row)
    const totalY = y;

    let wordsVal = numberToWordsUSD(parseFloat(record.grandTotal || 0));
    wordsVal = wordsVal.replace(/^(?:US\s*Dollar\s*:?|USD\s*:?)\s*/i, '');
    const labelText = "Amount Chargeable in words: US Dollar: ";
    const maxWordWidth = pageWidth - margin - 70 - (margin + 2); // 190 - 70 - 2 = 118

    // Measure label (normal) and value (bold) at font size 8.5
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const labelWidth = doc.getTextWidth(labelText);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    const valueWidth = doc.getTextWidth(wordsVal);
    const availableForValue = maxWordWidth - labelWidth;

    // Compress value via charSpace to always fit on the same line as the label
    const valueCharSpace = valueWidth > availableForValue
        ? (availableForValue - valueWidth) / (wordsVal.length - 1)
        : 0;

    const rowHeight = 9;
    doc.line(margin, totalY, pageWidth - margin, totalY);

    // 1. Draw label (normal) then value (bold) on the same line
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(labelText, margin + 2, totalY + 5.5);

    doc.setFont("helvetica", "bold");
    doc.text(wordsVal, margin + 2 + labelWidth, totalY + 5.5, { charSpace: valueCharSpace });

    // 2. Draw TOTAL on the RIGHT
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    const totalVal = record.grandTotal ? `$ ${parseFloat(record.grandTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '$ 0.00';
    doc.text(`TOTAL:-  ${totalVal}`, pageWidth - margin - 2, totalY + (rowHeight / 2) + 1.5, { align: 'right' });

    doc.line(margin, totalY + rowHeight, pageWidth - margin, totalY + rowHeight);
    y = totalY + rowHeight;

    // Declaration
    y += 2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10); // Increased from 8
    doc.text("Declaration:", margin + 2, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5); // Increased from 7
    const declLines = [
        "1.   Deliveries are quoted in good faith, however we shall not be responsible for delays due to reasons beyond our control.",
        "2.   We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct."
    ];
    doc.text(declLines[0], margin + 5, y + 11);
    doc.text(declLines[1], margin + 5, y + 16);

    doc.line(margin, y + 18, pageWidth - margin, y + 18);

    // Signature Area
    y += 18;

    const style = record.invoiceStyle || 'Style 1 SAA';

    if (style === 'Style 1 SAA') {
        // This generates the EXACT existing PDF layout (Buyer Left, Seller Right)
        doc.setFontSize(8.5);
        doc.text("For,", margin + 2, y + 3);

        // Buyer signature (Left)
        if (record.partySignature) {
            try {
                doc.addImage(record.partySignature, 'PNG', margin + 5, y + 3, 60, 12);
            } catch (e) {
                console.error('Error adding importer signature to PDF:', e);
            }
        }
        doc.line(margin + 5, y + 21, margin + 65, y + 21);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", margin + 35, y + 25, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Buyer", margin + 35, y + 29, { align: 'center' });

        // Seller signature (Right)
        if (record.exporterSignature) {
            try {
                doc.addImage(record.exporterSignature, 'PNG', pageWidth - margin - 65, y + 1, 60, 18);
            } catch (e) {
                console.error('Error adding exporter signature to PDF:', e);
            }
        }
        doc.line(pageWidth - margin - 65, y + 21, pageWidth - margin - 5, y + 21);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", pageWidth - margin - 35, y + 25, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Seller", pageWidth - margin - 35, y + 29, { align: 'center' });

    } else if (style === 'Style 2 AAS') {
        doc.setFontSize(8.5);
        doc.text("For,", margin + 2, y + 3);

        // Seller signature (Left)
        if (record.exporterSignature) {
            try {
                doc.addImage(record.exporterSignature, 'PNG', margin + 5, y + 1, 60, 18);
            } catch (e) {
                console.error('Error adding exporter signature to PDF:', e);
            }
        }
        doc.line(margin + 5, y + 18, margin + 65, y + 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", margin + 35, y + 22, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Seller", margin + 35, y + 26, { align: 'center' });

        // Buyer signature (Right)
        if (record.partySignature) {
            try {
                doc.addImage(record.partySignature, 'PNG', pageWidth - margin - 65, y + 3, 60, 12);
            } catch (e) {
                console.error('Error adding importer signature to PDF:', e);
            }
        }
        doc.line(pageWidth - margin - 65, y + 18, pageWidth - margin - 5, y + 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", pageWidth - margin - 35, y + 22, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Buyer", pageWidth - margin - 35, y + 26, { align: 'center' });

    } else {
        // Style 3 / Fallback - classic 3 column style with "Authorized Signatory" in the middle instead of "Advising Bank"
        doc.setFontSize(8.5);
        doc.text("For,", margin + 2, y + 3);

        // Seller signature (Left)
        if (record.exporterSignature) {
            try {
                doc.addImage(record.exporterSignature, 'PNG', margin + 5, y + 1, 50, 18);
            } catch (e) {
                console.error('Error adding exporter signature to PDF:', e);
            }
        }
        doc.line(margin + 5, y + 18, margin + 55, y + 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", margin + 25, y + 22, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Seller", margin + 25, y + 26, { align: 'center' });

        // Authorized Signatory (Middle)
        doc.line((pageWidth / 2) - 25, y + 18, (pageWidth / 2) + 25, y + 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", pageWidth / 2, y + 22, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Authorized Signature", pageWidth / 2, y + 26, { align: 'center' });

        // Buyer / Acceptor (Right)
        if (record.partySignature) {
            try {
                doc.addImage(record.partySignature, 'PNG', pageWidth - margin - 55, y + 3, 50, 12);
            } catch (e) {
                console.error('Error adding importer signature to PDF:', e);
            }
        }
        doc.line(pageWidth - margin - 55, y + 18, pageWidth - margin - 5, y + 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.text("Signature", pageWidth - margin - 30, y + 22, { align: 'center' });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("Buyer", pageWidth - margin - 30, y + 26, { align: 'center' });
    }

    // Append Bank Application Page as Page 2 (just like Packing List & TR)
    appendBankApplicationPage(doc, record);

    // Open in new tab with clean related filename
    const isRev = (record.revisions && record.revisions.length > 0) || String(record.piNumber || '').toLowerCase().includes('revised');
    const piNum = record.piNumber || record.originalPiNumber || (record.piNumbers && record.piNumbers.join('-')) || 'Draft';
    const fileName = `PI_${piNum}${isRev && !String(piNum).toLowerCase().includes('revised') ? '_REVISED' : ''}`;
    openPdfDocument(doc, fileName);
};
