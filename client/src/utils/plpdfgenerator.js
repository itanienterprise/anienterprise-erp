import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { appendTrTemplatePage } from './plTrTemplatePage';
import { appendNocApplicationPage } from './plNocApplicationPage';
import { sanitizePdfFileName } from './pdfPreviewHelper';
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

// Helper function to format dates
const formatDate = (dateString) => {
    if (!dateString) return '';
    try {
        if (typeof dateString === 'string') {
            const trimmed = dateString.trim();
            if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
                const [year, month, day] = trimmed.split('T')[0].split('-');
                return `${day}/${month}/${year}`;
            }
            if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}$/.test(trimmed)) {
                const parts = trimmed.split(/[\/\-]/);
                return `${parts[0].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[2]}`;
            }
        }
        const d = dateString instanceof Date ? dateString : new Date(dateString);
        if (isNaN(d.getTime())) return dateString;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    } catch (e) {
        return dateString;
    }
};

const formatExporterAddressOneLine = (addressStr) => {
    if (!addressStr) return '';
    return String(addressStr)
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean)
        .join('\n');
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

export const generatePLPDF = async (record, piRecords = [], lcRecords = [], importers = [], exporters = [], banks = [], ipRecords = [], trSetups = [], products = []) => {
    // Lightweight list strips productsImage; fetch full record when image is present
    if (record && !record.productsImage && record._id && record.hasImage !== false) {
        try {
            const fullRec = await api.get(`/api/packing-lists/${record._id}`);
            if (fullRec && fullRec.productsImage) {
                record = { ...record, productsImage: fullRec.productsImage };
            }
        } catch (err) {
            console.warn('Could not fetch full packing list image for PL PDF:', err);
        }
    }
    if (record && record.productsImage) {
        const normalizedImg = await normalizeImageForPdf(record.productsImage);
        if (normalizedImg && normalizedImg !== record.productsImage) {
            record = { ...record, productsImage: normalizedImg };
        }
    }

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.width;
    const pageHeight = doc.internal.pageSize.height;
    const margin = 10;

    // Resolve details using database records if missing
    const cleanPiNumber = (record.piNumber || '').replace(' (REVISED)', '').trim();
    const pi = piRecords.find(p => (p.piNumber || '').trim().toLowerCase() === cleanPiNumber.toLowerCase());
    const lc = lcRecords.find(l => l.lcNo === (record.lcNumber || pi?.lcNumber));
    const isPiRevised = (pi?.revisions && pi.revisions.length > 0) || (record.piNumber || '').includes('(REVISED)');

    const bankName = record.bankName || lc?.bankName || pi?.bankName || '';
    let branchName = record.branchName || lc?.bankBranch || pi?.bankBranch || '';
    const matchedBank = Array.isArray(banks) ? banks.find(b => (b.bankName || '').toLowerCase().trim() === bankName.toLowerCase().trim()) : null;
    if (!branchName && matchedBank && matchedBank.branches && matchedBank.branches.length > 0) {
        branchName = matchedBank.branches[0].branch;
    }
    const resolvedBankBin = record.bankBin || matchedBank?.binNo || matchedBank?.bin || matchedBank?.binNumber || lc?.bankBin || pi?.bankBin || '';
    const importer = importers.find(imp => imp.name === record.partyName);

    const preCarriageBy = record.preCarriageBy && record.preCarriageBy !== 'ROAD' ? record.preCarriageBy : (pi?.preCarriageBy || record.preCarriageBy || 'ROAD');
    const vesselFlightNo = record.vesselFlightNo && record.vesselFlightNo !== 'BY TRUCK' ? record.vesselFlightNo : (pi?.vesselFlightNo || record.vesselFlightNo || 'BY TRUCK');
    const portOfLoading = record.portOfLoading || pi?.portOfLoading || 'ANY PLACE OF INDIA';
    const portOfDischarge = record.portOfDischarge || pi?.portOfDischarge || '';
    const descriptionGoods = record.descriptionGoods || pi?.descriptionGoods || '';
    const countryOrigin = record.countryOrigin || pi?.countryOrigin || 'INDIA';
    const certification = record.certification || pi?.certification || '';
    const showSafta = certification && certification.toLowerCase().includes('safta');
    const indianBank = pi?.indianBank || '';

    // Page border setup (similar to PI Style 1)
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.rect(margin, margin, pageWidth - (margin * 2), pageHeight - (margin * 2));

    let y = margin + 5;

    // --- Header ---
    doc.setFont("helvetica", "bold");
    const exporterName = record.exporterName || 'ANI Enterprise';
    const expHeaderFontSize = fitFontSizeOneLine(doc, exporterName.toUpperCase(), pageWidth - (margin * 2) - 10, 16, 9, 'bold');
    doc.setFontSize(expHeaderFontSize);
    doc.text(exporterName.toUpperCase(), pageWidth / 2, y, { align: 'center' });
    y += 5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const exporterAddress = record.exporterAddress || '';
    const formattedAddress = formatExporterAddressOneLine(exporterAddress);
    const exporterLines = formattedAddress.split('\n');
    exporterLines.forEach(line => {
        if (line.trim()) {
            doc.text(line.trim(), pageWidth / 2, y, { align: 'center' });
            y += 4;
        }
    });

    const exporter = exporters?.find(e => e.name === (record.exporterName || pi?.exporterName));
    const exporterPhone = record.exporterContact || exporter?.phone || '';
    const exporterEmail = record.exporterEmail || exporter?.email || '';
    if (exporterPhone) {
        doc.text(`Phone: ${exporterPhone}`, pageWidth / 2, y, { align: 'center' });
        y += 4.5;
    }
    if (exporterEmail) {
        doc.text(`Email: ${exporterEmail}`, pageWidth / 2, y, { align: 'center' });
        y += 4.5;
    }
    if (!exporterPhone && !exporterEmail) {
        y += 2;
    } else {
        y += 1.5;
    }

    // Title
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.text("PACKING LIST", pageWidth / 2, y, { align: 'center' });

    // Double line under title
    y += 1.5;
    doc.setLineWidth(0.5);
    doc.line(pageWidth / 2 - 25, y, pageWidth / 2 + 25, y);
    y += 0.8;
    doc.line(pageWidth / 2 - 25, y, pageWidth / 2 + 25, y);
    y += 5.7;

    // --- Metadata Block (Table style, similar to PI layouts) ---
    const metadataStartY = y;

    // Grid measurements
    const leftColX = margin;
    const midX = pageWidth / 2;
    const colWidth = (pageWidth - (margin * 2)) / 2;
    const gridHeight = isPiRevised ? 55 : 44;

    // Outer borders of metadata grid
    doc.setLineWidth(0.2);
    doc.rect(leftColX, metadataStartY, pageWidth - (margin * 2), gridHeight);
    doc.line(midX, metadataStartY, midX, metadataStartY + gridHeight);

    // Left side: Importer details
    let leftY = metadataStartY + 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text("Importer / Buyer:", leftColX + 3, leftY);
    leftY += 4.5;
    doc.setFont("helvetica", "bold");
    const partyName = record.partyName || '';
    const partyFontSize = fitFontSizeOneLine(doc, partyName, colWidth - 8, 9, 6.5, 'bold');
    doc.setFontSize(partyFontSize);
    doc.text(partyName, leftColX + 3, leftY);
    leftY += 4.5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const buyerAddress = record.partyAddress || '';
    const buyerLines = buyerAddress.split('\n');
    const phone = record.partyContact || importer?.phone || '';
    const email = record.partyEmail || importer?.email || '';
    if (phone) {
        buyerLines.push(`Phone: ${phone}`);
    }
    if (email) {
        buyerLines.push(`Email: ${email}`);
    }
    buyerLines.slice(0, 8).forEach(line => {
        if (line.trim()) {
            doc.text(line.trim(), leftColX + 3, leftY);
            leftY += 4;
        }
    });

    // Right side: Packing List details & Reference numbers
    let rightY = metadataStartY + 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);

    doc.setFont("helvetica", "bold");
    doc.text("Invoice No:", midX + 3, rightY);
    doc.setFont("helvetica", "normal");
    doc.text(record.packingListNumber || '', midX + 32, rightY);
    rightY += 5;

    doc.setFont("helvetica", "bold");
    doc.text("Invoice Date:", midX + 3, rightY);
    doc.setFont("helvetica", "normal");
    doc.text(formatDate(record.date), midX + 32, rightY);
    rightY += 6;

    // Horizontal divider
    doc.line(midX, rightY - 2, pageWidth - margin, rightY - 2);

    if (isPiRevised) {
        const origPiNo = cleanPiNumber;
        const origPiDate = pi?.date || '';

        doc.setFont("helvetica", "bold");
        doc.text("Original PI No:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(origPiNo, midX + 35, rightY);
        rightY += 5;

        doc.setFont("helvetica", "bold");
        doc.text("Original PI Date:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(formatDate(origPiDate), midX + 35, rightY);
        rightY += 6;

        // Horizontal divider
        doc.line(midX, rightY - 2, pageWidth - margin, rightY - 2);

        doc.setFont("helvetica", "bold");
        doc.text("Revised PI No:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(record.piNumber || '', midX + 35, rightY);
        rightY += 5;

        doc.setFont("helvetica", "bold");
        doc.text("Revised PI Date:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(formatDate(record.piDate), midX + 35, rightY);
        rightY += 6;
    } else {
        doc.setFont("helvetica", "bold");
        doc.text("Proforma Invoice No:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        const piList = (record.piNumbers && Array.isArray(record.piNumbers) && record.piNumbers.length > 0)
            ? record.piNumbers.map(s => String(s).trim()).filter(Boolean)
            : (record.piNumber ? record.piNumber.split(',').map(s => s.trim()).filter(Boolean) : []);
        const displayPis = piList.length > 0 ? piList : [record.piNumber || ''];
        displayPis.forEach((pStr, pIdx) => {
            doc.text(pStr, midX + 35, rightY + (pIdx * 4));
        });
        rightY += (displayPis.length > 1 ? (displayPis.length * 4) + 1 : 5);

        doc.setFont("helvetica", "bold");
        doc.text("PI Date:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(formatDate(record.piDate), midX + 35, rightY);
        rightY += 6;
    }

    // Horizontal divider
    doc.line(midX, rightY - 2, pageWidth - margin, rightY - 2);

    if (record.lcNumber) {
        doc.setFont("helvetica", "bold");
        doc.text("L/C Number:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(record.lcNumber, midX + 32, rightY);
        rightY += 5;

        doc.setFont("helvetica", "bold");
        doc.text("L/C Date:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(formatDate(record.lcDate), midX + 32, rightY);
    } else {
        doc.setFont("helvetica", "bold");
        doc.text("Buyer's Order No:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        const boMaxW = (pageWidth - margin) - (midX + 32) - 2;
        const boFs = fitFontSizeOneLine(doc, record.buyerOrderNo || 'N/A', boMaxW, 9, 5, 'normal');
        doc.setFontSize(boFs);
        doc.text(record.buyerOrderNo || 'N/A', midX + 32, rightY);
        doc.setFontSize(9);
        rightY += 5;

        doc.setFont("helvetica", "bold");
        doc.text("Order Date:", midX + 3, rightY);
        doc.setFont("helvetica", "normal");
        doc.text(formatDate(record.buyerOrderDate), midX + 32, rightY);
    }

    y = metadataStartY + gridHeight;

    // --- Extra Transport Details Grid (Single Row, 4 Columns) ---
    const transStartY = y;
    const transHeight = 12;
    const cellW = (pageWidth - (margin * 2)) / 4;

    doc.rect(margin, transStartY, pageWidth - (margin * 2), transHeight);
    doc.line(margin + cellW, transStartY, margin + cellW, transStartY + transHeight);
    doc.line(margin + (cellW * 2), transStartY, margin + (cellW * 2), transStartY + transHeight);
    doc.line(margin + (cellW * 3), transStartY, margin + (cellW * 3), transStartY + transHeight);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);

    // Col 1: Pre-carriage
    doc.text("Pre-Carriage By", margin + 2, transStartY + 3.5);
    doc.setFont("helvetica", "normal");
    doc.text(preCarriageBy, margin + 2, transStartY + 8.5);

    // Col 2: Vessel/Truck
    doc.setFont("helvetica", "bold");
    doc.text("Vessel / Flight No / Truck No", margin + cellW + 2, transStartY + 3.5);
    doc.setFont("helvetica", "normal");
    doc.text(vesselFlightNo, margin + cellW + 2, transStartY + 8.5);

    // Col 3: Port of Loading
    doc.setFont("helvetica", "bold");
    doc.text("Port of Loading", margin + (cellW * 2) + 2, transStartY + 3.5);
    doc.setFont("helvetica", "normal");
    doc.text(portOfLoading, margin + (cellW * 2) + 2, transStartY + 8.5);

    // Col 4: Port of Discharge
    doc.setFont("helvetica", "bold");
    doc.text("Port of Discharge", margin + (cellW * 3) + 2, transStartY + 3.5);
    doc.setFont("helvetica", "normal");
    doc.text(portOfDischarge, margin + (cellW * 3) + 2, transStartY + 8.5);

    y = transStartY + transHeight;

    // --- Product / Item Table ---
    if (record.productsImage) {
        // Draw uploaded image instead of building the table
        try {
            const imgProps = doc.getImageProperties(record.productsImage);
            const imgWidth = contentWidth;
            const imgHeight = (imgProps.height * imgWidth) / imgProps.width;
            // Check if image fits on current page
            if (y + imgHeight + 10 > pageHeight - 20) {
                doc.addPage();
                y = 15;
            }
            doc.addImage(record.productsImage, imgProps.fileType || 'PNG', margin, y + 2, imgWidth, imgHeight);
            y += imgHeight + 6;
        } catch (e) {
            console.error('Error drawing products image:', e);
            y += 10;
        }
    } else if (record.productsText) {
        // Draw custom text instead of building the table
        try {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(10);
            const lines = doc.splitTextToSize(record.productsText, contentWidth - 6);
            const lineH = 5;
            const textHeight = lines.length * lineH;
            if (y + textHeight + 10 > pageHeight - 20) {
                doc.addPage();
                y = 15;
            }
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.1);
            doc.rect(margin, y + 2, contentWidth, textHeight + 6);
            lines.forEach((line, idx) => {
                doc.text(line, margin + 3, y + 7 + (idx * lineH));
            });
            y += textHeight + 12;
        } catch (e) {
            console.error('Error drawing products text:', e);
            y += 10;
        }
    } else {
        const headers = [
            ['Marks & Nos', 'Description of Goods & HS Code', 'No. & Kind of Packages', 'Net Weight', 'Gross Weight']
        ];

        let totalBags = 0;
        let totalQty = 0;
        let totalNetWeight = 0;
        let totalGrossWeight = 0;

        const rows = [];
        const productsList = record.productsList || [];

        // Build description parts
        const descParts = [];

        if (descriptionGoods) {
            descParts.push(descriptionGoods);
        } else {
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

            let piDisplayStr = `PROFORMA INVOICE: ${piNo} Date:${piDate}`;
            if (isPiRevised) {
                if (record.lcAmendment) {
                    piDisplayStr = `PROFORMA INVOICE: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`;
                } else {
                    piDisplayStr = `PROFORMA INVOICE: ${cleanPiNumber} Date:${formatDate(pi?.date || '')} & REVISED PI NO: ${record.piNumber || ''} Date:${formatDate(record.piDate)}`;
                }
            }

            const buyerOrderRaw = String(record.buyerOrderNo || pi?.buyerOrderNo || '').trim();
            const fallbackDateStr = formatDate(record.buyerOrderDate || pi?.buyerOrderDate) || '';
            const parsedBO = parseBuyerOrder(buyerOrderRaw, fallbackDateStr);
            if (parsedBO && (parsedBO.prefixTitle || parsedBO.orderNoPart)) {
                const isDuplicate = !parsedBO.prefixTitle && parsedBO.orderNoPart === (record.piNumber || '').trim();
                if (!isDuplicate) {
                    const boPrefix = parsedBO.prefixTitle || "BUYER'S ORDER NO:";
                    const boDate = parsedBO.datePart ? ` ${parsedBO.datePart}` : '';
                    piDisplayStr += `\n& ${boPrefix} ${parsedBO.orderNoPart}${boDate}`;
                    if (parsedBO.validityNote) {
                        piDisplayStr += `\n(${parsedBO.validityNote})`;
                    }
                }
            }

            descParts.push(`IMPORTEDAGAINEST IRC NO-${irc}`);
            const cnDatePart = cnDate ? `, DATED.${cnDate}` : '';
            const amndPart = coverNoteAmnd ? `. ${coverNoteAmnd}` : '';
            descParts.push(`UNDER INSURANCE COVER NOTE NO: ${coverNote}${cnDatePart}${amndPart} OF ${insuranceCo}, BOGURA BRANCH, BOGURA, BANGLADESH.\n`);
            descParts.push(`WE CERTIFY THAT THE COUNTRY OF ORIGIN IS MARKED IN ALL THE\nPACKETS/BAGS. WE DO THAT THE GOODS ARE SHIPED STRICTLY IN\nACCORDANCE WITH THE SPECIFICATION HERE BY CERTIFY QUANTITY AND\nPRICE AS PER ${piDisplayStr}`);
            const trDateStr = record.trDate ? formatDate(record.trDate) : '';
            const trStr = record.trNumber ? `UNDER TR NO.${record.trNumber}${trDateStr ? ` DATE:${trDateStr}` : ''}\n\n` : '';
            if (trStr) descParts.push(trStr);
            if (showSafta) {
                const ipNumberVal = record.ipNumber || pi?.ipNumber || '';
                const ipNumbersList = ipNumberVal.split(',').map(s => s.trim()).filter(Boolean);
                const ipDisplayStr = ipNumbersList.length > 0 ? ipNumbersList.map(ipNo => {
                    const ipRec = ipRecords.find(i => i.ipNumber === ipNo);
                    const rawDate = ipRec?.openingDate || record.ipDate || pi?.ipDate || '';
                    const formattedIpDate = rawDate ? formatDate(rawDate) : '';
                    return formattedIpDate ? `${ipNo} DT.${formattedIpDate}` : ipNo;
                }).join(', ') : 'N/A';
                descParts.push(`IMPORT PERMIT NO. ${ipDisplayStr}`);
            }
            descParts.push(`IMPORTERS TIN NO.${tin}, & BIN-${bin}`);
            if (bankBin) descParts.push(`BANK BIN-${bankBin}\n`);
            descParts.push(`Export Standard packing`);
            descParts.push(`COUNTRY OF ORIGIN ${countryOrigin.toUpperCase()}`);
        }
        const extraDescText = descParts.join("\n");

        productsList.forEach((prod, index) => {
            // Calculations
            const bags = parseInt(prod.bagCount) || 0;
            const netW = parseFloat(prod.netWeight) || 0;
            const grossW = parseFloat(prod.grossWeight) || 0;

            totalBags += bags;
            totalNetWeight += netW;
            totalGrossWeight += grossW;

            const marks = record.marksNo || 'N/A';
            const hsCodeText = prod.hsCode ? `\n(H.S. CODE NO: ${prod.hsCode})` : '';
            let descText = `${prod.productName || ''}${hsCodeText}`;
            if (productsList.length === 1 && extraDescText) {
                descText += `\n\n${extraDescText}`;
            }

            const bagText = bags > 0 ? `${bags.toLocaleString('en-US')} BAGS` : 'N/A';

            rows.push([
                { content: index === 0 ? marks : '', styles: { valign: 'middle', halign: 'center' } },
                { content: descText, styles: { halign: extraDescText ? 'left' : 'center', fontSize: extraDescText ? 8 : 8.5 } },
                { content: bagText, styles: { halign: 'center', fontStyle: 'bold' } },
                { content: netW > 0 ? `${netW.toLocaleString('en-US', { maximumFractionDigits: 0 })} KG` : 'N/A', styles: { halign: 'center', fontStyle: 'bold' } },
                { content: grossW > 0 ? `${grossW.toLocaleString('en-US', { maximumFractionDigits: 0 })} KG` : 'N/A', styles: { halign: 'center', fontStyle: 'bold' } }
            ]);
        });

        if (productsList.length > 1 && extraDescText) {
            rows.push([
                { content: '', styles: { border: 'none' } },
                { content: extraDescText, styles: { halign: 'left', fontStyle: 'normal', fontSize: 8 } },
                { content: '', styles: { border: 'none' } },
                { content: '', styles: { border: 'none' } },
                { content: '', styles: { border: 'none' } }
            ]);
        }

        // Add sub-total / total row
        rows.push([
            { content: 'TOTAL', colSpan: 2, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalBags > 0 ? `${totalBags.toLocaleString('en-US')} BAGS` : 'N/A', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalNetWeight > 0 ? `${totalNetWeight.toLocaleString('en-US', { maximumFractionDigits: 0 })} KG` : 'N/A', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalGrossWeight > 0 ? `${totalGrossWeight.toLocaleString('en-US', { maximumFractionDigits: 0 })} KG` : 'N/A', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } }
        ]);

        autoTable(doc, {
            startY: y + 2,
            head: headers,
            body: rows,
            margin: { left: margin, right: margin },
            theme: 'plain',
            styles: {
                fontSize: 8.5,
                cellPadding: 4,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [240, 240, 240],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle'
            },
            columnStyles: {
                0: { width: 35 },
                1: { width: 55 },
                2: { width: 35 },
                3: { width: 32 },
                4: { width: 32 }
            },
            didDrawPage: (data) => {
                y = data.cursor.y;
            }
        });
        y = doc.lastAutoTable.finalY;

        y += 6;
    } // end else (no productsImage)

    // --- Bottom details (Declaration / Notes & Signatures) ---
    // Ensure all content fits on the page by limiting signature vertical start position
    const minRemainingSpace = 55;
    if (pageHeight - y < minRemainingSpace) {
        doc.addPage();
        // Redraw page border for the new page
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.3);
        doc.rect(margin, margin, pageWidth - (margin * 2), pageHeight - (margin * 2));
        y = margin + 10;
    }

    // Declaration box
    const decY = y;
    const decHeight = 16;
    doc.setLineWidth(0.2);
    doc.rect(margin, decY, pageWidth - (margin * 2), decHeight);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("Declaration:", margin + 3, decY + 4);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    const decText = "We declare that this packing list shows the actual details of the goods described and that all particulars (bag count, net weight, gross weight) are true and correct.";
    const splitDec = doc.splitTextToSize(decText, pageWidth - (margin * 2) - 8);
    doc.text(splitDec, margin + 3, decY + 8.5);

    y = decY + decHeight + 8;

    // Signatures (Style 1 Layout: Buyer Left, Seller Right)
    doc.setFontSize(8.5);
    doc.text("For,", margin + 2, y);

    const partySignature = record.partySignature || pi?.partySignature || importer?.signature || '';
    if (partySignature) {
        try {
            doc.addImage(partySignature, 'PNG', margin + 5, y, 60, 12);
        } catch (e) {
            console.error('Error adding buyer signature:', e);
        }
    }
    doc.line(margin + 5, y + 20, margin + 65, y + 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("Signature", margin + 35, y + 23.5, { align: 'center' });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Buyer", margin + 35, y + 28, { align: 'center' });

    // Seller signature (Right)
    const exporterSignature = record.exporterSignature || pi?.exporterSignature || exporter?.signature || '';
    if (exporterSignature) {
        try {
            doc.addImage(exporterSignature, 'PNG', pageWidth - margin - 65, y - 2, 60, 18);
        } catch (e) {
            console.error('Error adding exporter signature:', e);
        }
    }
    doc.line(pageWidth - margin - 65, y + 20, pageWidth - margin - 5, y + 20);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text("Signature", pageWidth - margin - 35, y + 23.5, { align: 'center' });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Seller", pageWidth - margin - 35, y + 28, { align: 'center' });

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

    const enrichedProductsList = (record.productsList || []).map((prod, idx) => {
        const piProd = pi?.productsList?.find(p => (p.productName || '').trim().toLowerCase() === (prod.productName || '').trim().toLowerCase()) || pi?.productsList?.[idx];
        const indHsCode = prod.hsCodeInd || piProd?.hsCodeInd || pi?.hsCodeInd || '';
        const isIndHsEnabled = Boolean(indHsCode && isIndianHsCodeEnabled(prod, idx));
        return {
            ...prod,
            bagCount: prod.bagCount,
            packingType: prod.packingType,
            hsCodeInd: indHsCode,
            showIndHsCode: isIndHsEnabled,
            freight: prod.freight || piProd?.freight || '',
            totalFreight: prod.totalFreight || piProd?.totalFreight || ''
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

    let computedGrandTotal = 0;
    (record.productsList || []).forEach(prod => {
        const qty = parseFloat(prod.quantity) || 0;
        const rate = parseFloat(prod.rate) || 0;
        const amt = qty * rate;
        const frt = parseFloat(prod.freight) || 0;
        computedGrandTotal += amt + frt;
    });

    const trPiGrandTotal = (computedGrandTotal > 0 ? computedGrandTotal : '') || pi?.grandTotal || record.totalAmount || record.grandTotal || '';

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
        countryOrigin: record.countryOrigin || pi?.countryOrigin,
        portOfDischarge: record.portOfDischarge || pi?.portOfDischarge
    }, { piRecords, lcRecords, importers, exporters, banks, ipRecords, products });

    // Save/Download PDF with clean related name and metadata
    const plNum = record.packingListNumber || record.lcNo || 'Draft';
    const cleanName = sanitizePdfFileName(`Packing_List_${plNum}`);
    doc.setProperties({
        title: cleanName,
        subject: cleanName,
        author: 'ANI Enterprise ERP'
    });
    doc.save(`${cleanName}.pdf`);
};
