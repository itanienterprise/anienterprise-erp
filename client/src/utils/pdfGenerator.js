import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { calculateStockData, getGroupedBrandList } from './stockHelpers';
import { preloadFrauncesFont, ensureFrauncesFont } from './frauncesFontLoader';
import { preloadBengaliFont, ensureBengaliFont } from './bengaliFontLoader';
import { computeCustomerBalance, compareTransactions, getIsoDateString, calculatePurchaseRemainingQty } from './helpers';
import { getAdjustedLcValues, getRecCostingKg, getLcMilestoneFinances, calculateLcConclusion, getLcOpenCostMap, getLcOpenCost } from './lcValueUtils';
import { api } from './api';
import { openPdfDocument, sanitizePdfFileName } from './pdfPreviewHelper';

const formatDate = (dateString) => {
    if (!dateString) return '-';

    // Check if dateString is already in DD/MM/YYYY format or similar that doesn't need splitting by '-'
    if (typeof dateString === 'string' && dateString.includes('/')) return dateString;

    const parts = dateString.split('-');
    if (parts.length === 3) {
        const day = parts[2].padStart(2, '0');
        const month = parts[1].padStart(2, '0');
        const year = parts[0];
        return `${day}/${month}/${year}`;
    }
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return '-';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
};

const numberToWords = (amount) => {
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

    if (amount === 0) return 'Zero Taka Only';

    const parts = Math.abs(amount).toFixed(2).split('.');
    let num = parseInt(parts[0]);
    let cents = parseInt(parts[1]);

    let words = '';

    if (num >= 10000000) {
        words += convertChunk(Math.floor(num / 10000000)) + 'Crore ';
        num %= 10000000;
    }
    if (num >= 100000) {
        words += convertChunk(Math.floor(num / 100000)) + 'Lac ';
        num %= 100000;
    }
    if (num >= 1000) {
        words += convertChunk(Math.floor(num / 1000)) + 'Thousand ';
        num %= 1000;
    }
    if (num > 0) {
        words += convertChunk(num);
    }

    words += 'Taka ';

    if (cents > 0) {
        words += 'And Paisa ' + convertChunk(cents) + ' ';
    }

    words += 'Only';

    return (amount < 0 ? 'Negative ' : '') + words.replace(/\s+/g, ' ').trim();
};

export const generateMoneyReceiptPDF = async (payment) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;
        const contentWidth = pageWidth - (margin * 2);

        // --- Background Patterns (Organic Waves - Adjusted for Portrait) ---
        doc.setFillColor(255, 247, 237);
        doc.circle(0, 0, 35, 'F');
        doc.setFillColor(254, 215, 170);

        doc.setFillColor(255, 247, 237);
        doc.circle(pageWidth, pageHeight, 45, 'F');
        doc.setFillColor(254, 215, 170);
        doc.circle(0, pageHeight, 30, 'F');

        // Load and embed company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 22, 22);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 20, 20, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(18);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 10, margin + 13, { align: 'center' });
        }

        doc.setTextColor(20, 25, 35);
        doc.setFontSize(28);
        doc.setFont('helvetica', 'bold');
        doc.text("ANI ENTERPRISE", margin + 24, margin + 13);

        // Contact Info (Company) - Structured Multi-line
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 3, { align: 'right', lineHeightFactor: 1.15 });

        // --- Body Section ---
        let y = margin + 40;
        doc.setFontSize(12);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'bold');

        // Helper for dotted lines
        const drawDottedLine = (x1, y1, x2) => {
            doc.setDrawColor(200);
            doc.setLineWidth(0.1);
            doc.setLineDashPattern([0.5, 1], 0);
            doc.line(x1, y1, x2, y1);
            doc.setLineDashPattern([], 0);
        };

        const labelWidth = 40;
        const rightColStart = margin + 105;

        // Line 1: Date (Left) | Receipt No (Right)
        doc.text("Date", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(formatDate(payment.date), margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Receipt No :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.receiptNo || '000000', rightColStart + 28, y);
        drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);

        y += 12;
        // Line 2: Received from (Left) | Address (Right)
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Party Name", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);

        const partyNameText = payment.companyName || payment.customerName || 'N/A';
        const partyNameWidth = (rightColStart - 5) - (margin + labelWidth);
        const partyNameLines = doc.splitTextToSize(partyNameText, partyNameWidth);

        partyNameLines.forEach((line, index) => {
            doc.text(line, margin + labelWidth, y + (index * 5));
        });

        const partyNameLastY = y + ((partyNameLines.length - 1) * 5);
        drawDottedLine(margin + labelWidth, partyNameLastY + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Contact :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.phone || '—', rightColStart + 28, y);
        drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);

        y += 12 + ((partyNameLines.length - 1) * 5);
        // Line 3: Address (Full Width)
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Address", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.address || '—', margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, pageWidth - margin);

        y += 14;
        // --- Payment Details Table ---
        const tableItems = payment.items || [payment];
        const tableBody = tableItems.map((item, idx) => [
            (idx + 1).toString(),
            item.method || '—',
            item.bankName || '—',
            item.branch || '—',
            item.accountNo || '—',
            'TK. ' + (parseFloat(item.amount) || 0).toLocaleString('en-IN')
        ]);

        autoTable(doc, {
            startY: y,
            head: [['#', 'Payment Method', 'Bank Name', 'Branch', 'Account No', 'Amount']],
            body: tableBody,
            theme: 'grid',
            styles: {
                fontSize: 9.5,
                cellPadding: 3,
                textColor: [0, 0, 0],
                lineColor: [226, 232, 240],
                lineWidth: 0.2,
            },
            headStyles: {
                fillColor: [249, 115, 22],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                fontSize: 9,
                halign: 'center',
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 10 },
                1: { halign: 'center' },
                2: { halign: 'center' },
                3: { halign: 'center' },
                4: { halign: 'center' },
                5: { halign: 'right', fontStyle: 'bold' },
            },
            margin: { left: margin, right: margin },
        });

        y = doc.lastAutoTable.finalY + 10;

        // Numeric Amount Box (Centered in Portrait)
        doc.setFillColor(241, 245, 249);
        doc.roundedRect(margin + 25, y - 4, contentWidth - 50, 15, 5, 5, 'F');
        doc.setFontSize(16);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'bold');
        doc.text("TK.   " + parseFloat(payment.amount).toLocaleString('en-IN'), pageWidth / 2, y + 1.5, { align: 'center' });
        const amountWords = numberToWords(parseFloat(payment.amount) || 0);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text("Amount :  " + amountWords, pageWidth / 2, y + 7.5, { align: 'center' });

        // --- Bottom Section ---
        y += 25;

        // Financial Summary (Left)
        doc.setFontSize(10.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);

        const startY = y;
        const discountAmt = parseFloat(payment.discount !== undefined && payment.discount !== null ? payment.discount : 0) ||
            (payment.items || []).reduce((sum, item) => sum + (parseFloat(item.discount) || 0), 0);
        const dueBal = parseFloat(payment.balanceDue) || 0;
        const prevBal = payment.previousBalance !== undefined && payment.previousBalance !== null
            ? (parseFloat(payment.previousBalance) || 0)
            : (dueBal + (parseFloat(payment.amount) || 0) + discountAmt);

        doc.text("Amount of Balance", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.text(prevBal.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        y += 8.5;
        doc.text("Payment Amount", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text(parseFloat(payment.amount).toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        y += 8.5;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text("Discount", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.text(discountAmt.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        y += 8.5;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text("Balance Due", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.text(dueBal.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        // Payment Method Checkboxes (Middle-Right) - Compact Layout
        const allUsedMethods = (payment.items || [payment]).map(item => item.method);
        const methodYStart = startY;
        const methodX = margin + 90;
        const col2X = methodX + 45;

        // Row layout: [method, x, y]
        const methodLayout = [
            ['Cash', methodX, methodYStart],
            ['Bank Deposit', methodX, methodYStart + 7],
            ['Online Banking', col2X, methodYStart + 7],
            ['Mobile Banking', methodX, methodYStart + 14],
            ['Cheque', methodX, methodYStart + 21],
        ];

        methodLayout.forEach(([m, mx, my]) => {
            doc.setDrawColor(200);
            doc.setLineWidth(0.2);
            doc.circle(mx, my - 1, 1.8, 'S');
            if (allUsedMethods.includes(m)) {
                doc.setFillColor(249, 115, 22);
                doc.circle(mx, my - 1, 1.0, 'FD');
            }
            doc.setFontSize(10);
            doc.setTextColor(0, 0, 0);
            doc.text(m, mx + 6, my);
        });



        // Signature (Bottom Right)
        doc.setDrawColor(180);
        doc.setLineWidth(0.5);
        doc.line(pageWidth - margin - 60, pageHeight - margin - 20, pageWidth - margin, pageHeight - margin - 20);
        doc.setFontSize(11);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'normal');
        doc.text("Authorized Signature", pageWidth - margin - 30, pageHeight - margin - 14, { align: 'center' });

        const receiptNo = payment.receiptNo || payment.voucherNo || payment.moneyReceiptNo || 'Receipt';
        const custName = payment.customerName || payment.partyName || '';
        openPdfDocument(doc, `Money_Receipt_${receiptNo}${custName ? '_' + custName : ''}`);
    } catch (error) {
        console.error("Money Receipt Error:", error);
        alert(`Failed to generate receipt: ${error.message}`);
    }
};

export const generateLCReceiveReportPDF = (reportData, filters, summary) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5; // Reduced margin to 5mm to maximize table width in landscape

        const getIHPkt = (item) => {
            if (item.inHousePacket !== undefined && item.inHousePacket !== '') return parseFloat(item.inHousePacket) || 0;
            return (parseFloat(item.packet) || 0) - (parseFloat(item.sweepedPacket) || 0);
        };

        const getIHQty = (item) => {
            if (item.inHouseQuantity !== undefined && item.inHouseQuantity !== '') return parseFloat(item.inHouseQuantity) || 0;
            const ihPkt = getIHPkt(item);
            const size = parseFloat(item.packetSize) || 0;
            if (size > 0) return ihPkt * size;
            // Fallback for zero size: use weight-based calculation directly from arrival - shortage
            return (parseFloat(item.quantity) || 0) - (parseFloat(item.sweepedQuantity) || 0);
        };

        const formatPktDisplay = (pkt, qty, size) => {
            const pSize = parseFloat(size) || 0;
            const whole = Math.floor(pkt);
            const rem = Math.round(qty - (whole * pSize));
            if (pSize <= 0) return Math.round(pkt).toString();
            return `${whole}${rem > 0 ? ` - ${rem} kg` : ''}`;
        };

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0); // Changed from 100 to 0 (Black)
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("LC RECEIVE REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        doc.setFontSize(10);

        // Left Side: Date Range, LC No
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, margin + 25, yPos);

        if (filters.lcNo) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No:", margin, yPos);
            doc.setFont('helvetica', 'bold');
            doc.text(filters.lcNo, margin + 25, yPos);
        }

        // Right Side: Printed On
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'normal');
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, 47, { align: 'right' });

        // Calculate Totals for the Summary Card and Footer
        const totalIHQuantity = reportData.reduce((sum, item) => sum + Math.max(0, getIHQty(item)), 0);
        const totalIHPackets = reportData.reduce((sum, item) => sum + Math.max(0, getIHPkt(item)), 0);
        const totalShortage = reportData.reduce((sum, item) => sum + Math.max(0, parseFloat(item.sweepedQuantity) || 0), 0);

        // Draw Single Summary Card just below info row
        const cardWidth = 80;
        const cardLineHeight = 6;
        const cardHeight = 30;
        const cardX = (pageWidth - cardWidth) / 2;
        const cardY = yPos + 3;

        // Draw background/border for the card
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);
        doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

        // Draw card content
        doc.setFontSize(9);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');

        let currentY = cardY + 2;

        // Line 1: TOTAL TRUCKS
        currentY += cardLineHeight;
        doc.text("TOTAL TRUCKS", cardX + 5, currentY);
        doc.text(":", cardX + 43, currentY);
        doc.text((summary.totalTrucks || '0').toString(), cardX + 46, currentY);

        // Line 2: TOTAL QUANTITY
        currentY += cardLineHeight;
        doc.text("TOTAL QUANTITY", cardX + 5, currentY);
        doc.text(":", cardX + 43, currentY);
        doc.text(`${Math.round(summary.totalQuantity).toLocaleString('en-US')} ${summary.unit || 'Kg'}`, cardX + 46, currentY);

        // Line 3: TOTAL SHORT
        currentY += cardLineHeight;
        doc.text("TOTAL SHORT", cardX + 5, currentY);
        doc.text(":", cardX + 43, currentY);
        doc.text(`${Math.round(totalShortage).toLocaleString('en-US')} ${summary.unit || 'Kg'}`, cardX + 46, currentY);

        // Line 4: TOTAL STOCK QTY
        currentY += cardLineHeight;
        doc.text("TOTAL STOCK QTY", cardX + 5, currentY);
        doc.text(":", cardX + 43, currentY);
        doc.text(`${Math.round(totalIHQuantity).toLocaleString('en-US')} ${summary.unit || 'Kg'}`, cardX + 46, currentY);

        // --- Data Preparation ---
        // 1. Group by Date + LC No (matches UI logic but adds Date for safer merging)
        const lcGroups = Object.values(reportData.reduce((acc, item) => {
            const dateStr = formatDate(item.date);
            const key = `${dateStr}_${item.lcNo || 'unknown'}`;
            if (!acc[key]) {
                acc[key] = {
                    date: item.date,
                    lcNo: item.lcNo,
                    importer: item.importer,
                    billOfEntry: item.billOfEntry,
                    entries: []
                };
            }
            acc[key].entries.push(item);
            return acc;
        }, {})).sort((a, b) => new Date(a.date) - new Date(b.date));

        const tableRows = [];

        lcGroups.forEach((lcGroup) => {
            // 2. Group by Product + Truck within LC
            const productSubGroups = Object.values(lcGroup.entries.reduce((acc, item) => {
                const key = `${item.productName}-${item.truckNo}`;
                if (!acc[key]) {
                    acc[key] = {
                        productName: item.productName,
                        truckNo: item.truckNo,
                        brandDetails: []
                    };
                }
                acc[key].brandDetails.push(item);
                return acc;
            }, {}));

            productSubGroups.forEach((subGroup) => {
                const hasSubTotal = subGroup.brandDetails.length > 1;
                const totalRowsForSubGroup = subGroup.brandDetails.length + (hasSubTotal ? 1 : 0);
                let isFirstRowOfProduct = true;

                subGroup.brandDetails.forEach((item, i) => {
                    const row = [];

                    // Group Columns: Date, LC No, Importer, BOE No, Truck, Product (Span across sub-group)
                    if (isFirstRowOfProduct) {
                        row.push({ content: formatDate(lcGroup.date), rowSpan: totalRowsForSubGroup, styles: { valign: 'top', halign: 'center' } });
                        row.push({ content: lcGroup.lcNo || '-', rowSpan: totalRowsForSubGroup, styles: { valign: 'top', fontStyle: 'bold', textColor: [0, 0, 0], halign: 'center' } });
                        row.push({ content: lcGroup.importer || '-', rowSpan: totalRowsForSubGroup, styles: { valign: 'top', halign: 'left' } });
                        row.push({ content: lcGroup.billOfEntry || '-', rowSpan: totalRowsForSubGroup, styles: { valign: 'top', halign: 'center' } });
                        row.push({ content: item.truckNo || '-', rowSpan: totalRowsForSubGroup, styles: { valign: 'top', halign: 'center' } });
                        row.push({ content: (item.productName || '-').toUpperCase(), rowSpan: totalRowsForSubGroup, styles: { valign: 'top', fontStyle: 'bold', halign: 'center' } });
                    }

                    // Detail Columns (Unique per row): Brand, Packet
                    row.push(item.brand || '-');
                    row.push(item.packet || '0');

                    if (isFirstRowOfProduct) {
                        isFirstRowOfProduct = false;
                    }

                    // Numeric Columns (Unique per row): QTY, SHORT, IH QTY, IH BAG
                    row.push(`${Math.round(item.quantity)} ${item.unit}`);
                    row.push(`${Math.round(item.sweepedQuantity)} ${item.unit}`);
                    row.push(`${Math.round(getIHQty(item))} ${item.unit}`);
                    row.push(`${formatPktDisplay(getIHPkt(item), getIHQty(item), item.packetSize)}`);

                    tableRows.push(row);
                });

                // Add Sub-Total Row if group has more than one entry
                if (hasSubTotal) {
                    const subTotalRow = [
                        { content: 'SUB TOTAL', styles: { fontStyle: 'italic', halign: 'left' } },
                        '', // Empty Packet col
                        { content: `${Math.round(subGroup.brandDetails.reduce((sum, e) => sum + Math.max(0, parseFloat(e.quantity) || 0), 0))} ${subGroup.brandDetails[0].unit}`, styles: { fontStyle: 'bold', halign: 'right' } },
                        { content: `${Math.round(subGroup.brandDetails.reduce((sum, e) => sum + Math.max(0, parseFloat(e.sweepedQuantity) || 0), 0))} ${subGroup.brandDetails[0].unit}`, styles: { fontStyle: 'bold', halign: 'right' } },
                        { content: `${Math.round(subGroup.brandDetails.reduce((sum, e) => sum + Math.max(0, getIHQty(e)), 0))} ${subGroup.brandDetails[0].unit}`, styles: { fontStyle: 'bold', halign: 'right' } },
                        {
                            content: (() => {
                                const totalWhole = subGroup.brandDetails.reduce((sum, e) => sum + Math.floor(Math.max(0, getIHPkt(e))), 0);
                                const totalRem = Math.round(subGroup.brandDetails.reduce((sum, e) => {
                                    const pkt = Math.max(0, getIHPkt(e));
                                    const qty = Math.max(0, getIHQty(e));
                                    const size = parseFloat(e.packetSize) || 0;
                                    const whole = Math.floor(pkt);
                                    return sum + (qty - (whole * size));
                                }, 0));
                                return `${totalWhole}${totalRem > 0 ? ` - ${totalRem} kg` : ''}`;
                            })(),
                            styles: { fontStyle: 'bold', halign: 'right' }
                        }
                    ];
                    tableRows.push(subTotalRow);
                }
            });
        });

        // --- Table ---
        autoTable(doc, {
            startY: cardY + cardHeight + 6,
            head: [['Date', 'LC No', 'Importer', 'BOE No', 'Truck', 'Product', 'Brand', 'Bag', 'QTY', 'SHORT', 'Stock QTY', 'Stock Bag']],
            body: tableRows,
            foot: [[
                { content: 'GRAND TOTAL', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: summary.totalPackets.toString(), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(summary.totalQuantity)} ${summary.unit}`, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(totalShortage)} ${summary.unit}`, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(totalIHQuantity)} ${summary.unit}`, styles: { halign: 'right', fontStyle: 'bold' } },
                {
                    content: (() => {
                        const totalWhole = reportData.reduce((sum, item) => sum + Math.floor(Math.max(0, getIHPkt(item))), 0);
                        const totalRem = Math.round(reportData.reduce((sum, item) => {
                            const pkt = Math.max(0, getIHPkt(item));
                            const qty = Math.max(0, getIHQty(item));
                            const size = parseFloat(item.packetSize) || 0;
                            const whole = Math.floor(pkt);
                            return sum + (qty - (whole * size));
                        }, 0));
                        return `${totalWhole}${totalRem > 0 ? ` - ${totalRem} kg` : ''}`;
                    })(),
                    styles: { halign: 'right', fontStyle: 'bold' }
                }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9.0,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.15,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.15
            },
            footStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.15
            },
            margin: { left: margin, right: margin },
            columnStyles: {
                0: { cellWidth: 21, halign: 'center' }, // Date
                1: { cellWidth: 28, fontStyle: 'bold', textColor: [0, 0, 0], halign: 'center' }, // LC No
                2: { cellWidth: 35, overflow: 'hidden' },   // Importer
                3: { cellWidth: 21, halign: 'center' }, // BOE No
                4: { cellWidth: 12, halign: 'center' }, // Truck
                5: { cellWidth: 26, halign: 'left' }, // Product
                6: { cellWidth: 36, halign: 'left' },   // Brand
                7: { cellWidth: 17, halign: 'center' },  // Bag
                8: { cellWidth: 21, halign: 'right' },  // QTY
                9: { cellWidth: 18, halign: 'right' }, // SHORT
                10: { cellWidth: 25, halign: 'right' }, // IH QTY
                11: { cellWidth: 25, halign: 'right' }  // IH BAG
            }
        });

        // --- Signatures ---
        let sigY = doc.lastAutoTable.finalY + 20;
        if (sigY + 15 > pageHeight) {
            doc.addPage();
            sigY = 25;
        }
        const sigWidth = 35;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineDashPattern([1, 1], 0);

        // Sig 1
        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.setFontSize(7);
        doc.setTextColor(0);
        doc.text("PREPARED BY", margin + (sigWidth / 2), sigY + 5, { align: 'center' });

        // Sig 2
        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + (sigWidth / 2), sigY + 5, { align: 'center' });

        // Sig 3
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - (sigWidth / 2), sigY + 5, { align: 'center' });

        // Open in new tab with clean related filename
        const reportDateStr = filters?.date || (filters?.startDate ? `${filters.startDate}_to_${filters.endDate || ''}` : '');
        openPdfDocument(doc, `LC_Receive_Report${reportDateStr ? '_' + reportDateStr : ''}`);
    } catch (error) {
        console.error("PDF Generation Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateStockReportPDF = async (stockData, filters, reportType = 'short', stockRecords, warehouseData, salesRecords, products, damages = [], searchQuery = '', activeBaseline = null, lcRecords = []) => {
    try {
        const doc = new jsPDF();
        const lcCostMap = getLcOpenCostMap(lcRecords);

        const displayUnit = filters?.displayUnit || (typeof localStorage !== 'undefined' ? localStorage.getItem('stock_displayUnit_default') : null) || 'BOTH';
        const showBag = displayUnit === 'BOTH' || displayUnit === 'BAG';
        const showQty = displayUnit === 'BOTH' || displayUnit === 'QTY';

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Load company logo (same as P&L)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to P&L) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 40, y, 80, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("STOCK REPORT", pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} — ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (searchQuery) filterParts.push(`Search: ${searchQuery}`);
        const filterText = filterParts.join('   |   ');

        // Center: Date Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // Center: Product Card
        const prodNameStr = filters.productName
            ? (Array.isArray(filters.productName) ? filters.productName.join(', ') : filters.productName)
            : '';

        let yPos = y + 8;

        if (prodNameStr) {
            const prodLabel = `Product: ${prodNameStr}`;
            doc.setFontSize(10);
            doc.setFont('helvetica', 'bold');
            const prodTW = doc.getTextWidth(prodLabel);
            const prodPillW = prodTW + 12;
            const boxX = (pageWidth - prodPillW) / 2;
            doc.setFillColor(241, 245, 249);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.3);
            doc.roundedRect(boxX, yPos, prodPillW, 7.5, 2, 2, 'FD');
            doc.setTextColor(30, 41, 59);
            doc.text(prodLabel, pageWidth / 2, yPos + 5.2, { align: 'center' });
            yPos += 9.5;
        }

        const warehousesToRender = (filters.warehouse === 'All Warehouses' && stockRecords)
            ? (() => {
                const fromStock = stockRecords.map(item => (item.warehouse || item.whName || '').trim()).filter(Boolean);
                const fromWh = warehouseData ? warehouseData.map(item => (item.whName || item.warehouse || '').trim()).filter(Boolean) : [];
                const fromBaseline = (activeBaseline && Array.isArray(activeBaseline.snapshotRecords)) ? activeBaseline.snapshotRecords.map(s => (s.warehouse || s.whName || '').trim()).filter(Boolean) : [];
                const options = [...new Set([...fromStock, ...fromWh, ...fromBaseline])].sort();

                // Priority: HILI first, then BOGURA, then others
                const hili = options.filter(o => o.toUpperCase().includes('HILI'));
                const bogura = options.filter(o => o.toUpperCase().includes('BOGURA'));
                const others = options.filter(o => !o.toUpperCase().includes('HILI') && !o.toUpperCase().includes('BOGURA'));
                const sortedOptions = [...hili, ...bogura, ...others];

                return sortedOptions.map(wh => ({
                    name: wh,
                    data: calculateStockData(stockRecords, { ...filters, warehouse: wh, reportType }, searchQuery, warehouseData, salesRecords, products, damages, activeBaseline)
                })).filter(w => w.data.displayRecords.length > 0);
            })()
            : [{ name: filters.warehouse, data: stockData }];

        // Helper for packet/remainder calculation
        const calculatePktRemainderLocal = (qty, size) => {
            const numQty = parseFloat(qty) || 0;
            const numSize = parseFloat(size) || 0;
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

        // Global Summary Calculations for Cards
        const globalGrandTotalPktStr = (() => {
            let totalWhole = stockData.displayRecords.reduce((accWhole, item) => accWhole + item.brandList.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).whole, 0), 0);
            let totalRem = Math.round(stockData.displayRecords.reduce((accRem, item) => accRem + item.brandList.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).remainder, 0), 0));
            const pktSize = stockData.displayRecords[0]?.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
            if (pktSize > 0 && Math.abs(totalRem) >= pktSize) { const ex = Math.floor(Math.abs(totalRem) / pktSize); totalWhole += totalRem >= 0 ? ex : -ex; totalRem = totalRem % pktSize; }
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();

        const globalInHousePktStr = (() => {
            let totalWhole = stockData.displayRecords.reduce((accWhole, item) => accWhole + item.brandList.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.inHouseQuantity) || 0), ent.packetSize).whole, 0), 0);
            let totalRem = Math.round(stockData.displayRecords.reduce((accRem, item) => accRem + item.brandList.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.inHouseQuantity) || 0), ent.packetSize).remainder, 0), 0));
            const pktSize = stockData.displayRecords[0]?.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
            if (pktSize > 0 && Math.abs(totalRem) >= pktSize) { const ex = Math.floor(Math.abs(totalRem) / pktSize); totalWhole += totalRem >= 0 ? ex : -ex; totalRem = totalRem % pktSize; }
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();

        const globalTotalSalePktStr = (() => {
            const totalWhole = stockData.displayRecords.reduce((accWhole, item) => accWhole + item.brandList.reduce((sum, ent) => sum + Math.floor(parseFloat(ent.salePacket) || 0), 0), 0);
            const totalRem = Math.round(stockData.displayRecords.reduce((accRem, item) => accRem + item.brandList.reduce((sum, ent) => sum + (parseFloat(ent.saleQuantity) || 0) - (Math.floor(parseFloat(ent.salePacket) || 0) * (parseFloat(ent.packetSize) || 0)), 0), 0));
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();

        const globalTotalShortagePktStr = (() => {
            const totalWhole = stockData.displayRecords.reduce((accWhole, item) => accWhole + item.brandList.reduce((sum, ent) => sum + Math.floor((parseFloat(ent.sweepedQuantity) || 0) / (parseFloat(ent.packetSize) || 30)), 0), 0);
            const totalRem = Math.round(stockData.displayRecords.reduce((accRem, item) => accRem + item.brandList.reduce((sum, ent) => sum + (parseFloat(ent.sweepedQuantity) || 0) % (parseFloat(ent.packetSize) || 30), 0), 0));
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();

        const globalTotalDamagePktStr = (() => {
            const totalWhole = stockData.displayRecords.reduce((accWhole, item) => accWhole + item.brandList.reduce((sum, ent) => sum + Math.floor((parseFloat(ent.damageQuantity) || 0) / (parseFloat(ent.packetSize) || 30)), 0), 0);
            const totalRem = Math.round(stockData.displayRecords.reduce((accRem, item) => accRem + item.brandList.reduce((sum, ent) => sum + (parseFloat(ent.damageQuantity) || 0) % (parseFloat(ent.packetSize) || 30), 0), 0));
            return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
        })();

        if (warehousesToRender.length === 0) {
            doc.setFontSize(11);
            doc.setFont('helvetica', 'italic');
            doc.setTextColor(150, 150, 150);
            doc.text('No stock records found for the selected filters.', pageWidth / 2, yPos + 10, { align: 'center' });
            yPos += 20;
        }

        warehousesToRender.forEach((whItem, whIdx) => {
            const currentStockData = whItem.data;
            if (whIdx > 0) {
                if (yPos + 40 > pageHeight) {
                    doc.addPage();
                    yPos = 15;
                } else {
                    yPos += 6;
                }
            }

            if (whItem.name && whItem.name.trim() !== '') {
                // Compact warehouse badge
                const label = `WAREHOUSE: ${whItem.name.toUpperCase()}`;
                doc.setFontSize(8.5);
                doc.setFont('helvetica', 'bold');
                const textWidth = doc.getTextWidth(label);
                const pillW = textWidth + 12;
                const boxX = (pageWidth - pillW) / 2;

                doc.setFillColor(249, 115, 22);
                doc.roundedRect(boxX, yPos, pillW, 6, 1.5, 1.5, 'F');
                doc.setTextColor(255, 255, 255);
                doc.text(label, pageWidth / 2, yPos + 4.2, { align: 'center' });

                yPos += 8;
            }

            // --- Data Preparation ---
            const tableRows = [];
            const boldBottomRowIndices = new Set();
            const qualityEndRowIndices = new Set();
            const customLinesToDraw = [];

            const sortedDisplayRecords = [...currentStockData.displayRecords].map(item => {
                const validBrands = (item.brandList || []).filter(b => {
                    if (reportType === 'short') {
                        const inHouse = b.inHouseQuantity || 0;
                        const order = b.orderQuantity || 0;
                        const saleable = b.saleableQuantity || 0;
                        if (inHouse < -0.001 && order <= 0.001 && saleable >= -0.001) return false;
                        return inHouse > 0.001 || order > 0.001 || Math.abs(saleable) > 0.001;
                    }
                    if (reportType === 'price' || reportType === 'lc_price' || reportType === 'group') {
                        return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || Math.abs(b.saleableQuantity || 0) > 0.001;
                    }
                    return Math.abs(b.inHouseQuantity || 0) > 0.001 || (b.orderQuantity || 0) > 0.001 || (b.openingQuantity || 0) > 0.001 || (b.saleQuantity || 0) > 0.001;
                });
                if (validBrands.length === 0) return null;
                return { ...item, brandList: validBrands };
            }).filter(Boolean).sort((a, b) => (a.productName || '').localeCompare(b.productName || ''));

            sortedDisplayRecords.forEach((item, index) => {
                const brands = item.brandList || [];

                // Pre-calculate quality spans for quality badge placement in PDF Column 1
                const qualitySpans = [];
                let lastQ = null;
                brands.forEach((b, i) => {
                    const q = (b.quality && b.quality !== '-' && b.quality !== 'NO QUALITY') ? b.quality.trim().toUpperCase() : '';
                    if (q !== lastQ) {
                        lastQ = q;
                        qualitySpans[i] = { name: q, isStart: true };
                    } else {
                        qualitySpans[i] = { name: q, isStart: false };
                    }
                });

                // Pre-calculate brand spans within consecutive matching brand names
                const brandSpans = [];
                let lastB = null;
                let lastBIdx = -1;
                brands.forEach((b, i) => {
                    const brandName = (b.brand || 'No Brand').trim().toUpperCase();
                    if (brandName !== lastB) {
                        lastB = brandName;
                        lastBIdx = i;
                        brandSpans[i] = { name: b.brand, span: 1 };
                    } else {
                        brandSpans[lastBIdx].span++;
                        brandSpans[i] = { name: b.brand, span: 0 };
                    }
                });

                brands.forEach((ent, bIdx) => {
                    const row = [];

                    // Column 0: SL (only on first row of product)
                    if (bIdx === 0) {
                        row.push({
                            content: (index + 1).toString(),
                            styles: { valign: 'middle', halign: 'center', fontStyle: 'bold', lineWidth: 0 }
                        });
                    } else {
                        row.push({
                            content: '',
                            styles: { valign: 'middle', halign: 'center', lineWidth: 0 }
                        });
                    }

                    // Column 1: PRODUCT NAME & QUALITY BADGES
                    const qInfo = qualitySpans[bIdx];
                    if (bIdx === 0) {
                        const prodNameStr = (item.productName || '-').toUpperCase();
                        const hasStartQuality = qInfo && qInfo.isStart && qInfo.name;
                        if (hasStartQuality) {
                            row.push({
                                content: `${prodNameStr}\n${qInfo.name}`,
                                prodName: prodNameStr,
                                qualityName: qInfo.name,
                                styles: { valign: 'top', fontStyle: 'bold', halign: 'left', textColor: [0, 0, 0], lineWidth: 0 }
                            });
                        } else {
                            row.push({
                                content: prodNameStr,
                                styles: { valign: 'top', fontStyle: 'bold', halign: 'left', textColor: [0, 0, 0], lineWidth: 0 }
                            });
                        }
                    } else if (qInfo && qInfo.isStart && qInfo.name) {
                        row.push({
                            content: qInfo.name,
                            styles: { valign: 'top', fontStyle: 'bold', halign: 'left', textColor: [29, 78, 216], lineWidth: 0 }
                        });
                    } else {
                        row.push({
                            content: '',
                            styles: { valign: 'top', halign: 'left', lineWidth: 0 }
                        });
                    }

                    // Column 2: Brand (Clean brand name matching web view)
                    const displayBrand = (ent.brand || 'No Brand').trim();

                    const spanInfo = brandSpans[bIdx];
                    if (spanInfo && spanInfo.span > 0) {
                        row.push({
                            content: displayBrand,
                            styles: { halign: 'left' }
                        });
                    } else {
                        row.push({
                            content: '',
                            styles: { halign: 'left' }
                        });
                    }

                    // Detailed Numeric Data
                    if (reportType === 'detailed') {
                        const tQty = parseFloat(ent.totalInHouseQuantity) || 0;
                        const tSize = parseFloat(ent.packetSize) || 0;
                        const { whole: tW, remainder: tR } = calculatePktRemainderLocal(tQty, tSize);
                        if (showBag) row.push({ content: `${tW}${tR !== 0 ? ` - ${Math.abs(tR)} kg` : ''}`, styles: { halign: 'right' } });
                        if (showQty) row.push({ content: Math.round(tQty).toLocaleString('en-US'), styles: { halign: 'right' } });

                        const sQty = parseFloat(ent.saleQuantity) || 0;
                        const sSize = parseFloat(ent.packetSize) || 0;
                        const { whole: sW, remainder: sR } = calculatePktRemainderLocal(sQty, sSize);
                        if (showBag) row.push({ content: `${sW}${sR !== 0 ? ` - ${Math.abs(sR)} kg` : ''}`, styles: { halign: 'right' } });
                        if (showQty) row.push({ content: Math.round(sQty).toLocaleString('en-US'), styles: { halign: 'right' } });
                    }

                    // Price & Group Report Columns
                    if (reportType === 'price' || reportType === 'lc_price') {
                        row.push({ content: ent.lcNo || '—', styles: { halign: 'left' } });
                        const isLcPrice = reportType === 'lc_price';
                        const costVal = isLcPrice
                            ? getLcOpenCost(ent.lcNo, item.productName, lcCostMap)
                            : ent.purchasedPrice;
                        row.push({
                            content: (costVal && parseFloat(costVal) > 0)
                                ? (isLcPrice ? `$${parseFloat(costVal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `TK ${parseFloat(costVal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
                                : '—',
                            styles: { halign: 'right' }
                        });
                    } else if (reportType === 'group') {
                        row.push({ content: ent.lcNo || '—', styles: { halign: 'left' } });
                    }

                    // Closing / Saleable Data
                    const isSaleableMode = reportType === 'price' || reportType === 'lc_price' || reportType === 'group';
                    const rQty = parseFloat(isSaleableMode ? ent.saleableQuantity : ent.inHouseQuantity) || 0;
                    const rSize = parseFloat(ent.packetSize) || 0;
                    const { whole: rW, remainder: rR } = calculatePktRemainderLocal(rQty, rSize);
                    if (showBag) row.push({ content: `${rW}${rR !== 0 ? ` - ${Math.abs(rR)} kg` : ''}`, styles: { halign: 'right' } });
                    if (showQty) {
                        const qtyText = reportType === 'lc_price'
                            ? (rQty / 1000).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                            : Math.round(rQty).toLocaleString('en-US');
                        row.push({ content: qtyText, styles: { halign: 'right' } });
                    }

                    // Order & Saleable Data for Short Report
                    if (reportType === 'short') {
                        const ordQty = parseFloat(ent.orderQuantity) || 0;
                        const { whole: ordW, remainder: ordR } = calculatePktRemainderLocal(ordQty, rSize);
                        if (showBag) row.push({ content: `${ordW}${ordR !== 0 ? ` - ${Math.abs(ordR)} kg` : ''}`, styles: { halign: 'right' } });
                        if (showQty) row.push({ content: Math.round(ordQty).toLocaleString('en-US'), styles: { halign: 'right' } });

                        const salQty = parseFloat(ent.saleableQuantity) || 0;
                        const { whole: salW, remainder: salR } = calculatePktRemainderLocal(salQty, rSize);
                        if (showBag) row.push({ content: `${salW}${salR !== 0 ? ` - ${Math.abs(salR)} kg` : ''}`, styles: { halign: 'right' } });
                        if (showQty) row.push({ content: Math.round(salQty).toLocaleString('en-US'), styles: { halign: 'right' } });
                    }

                    tableRows.push(row);

                    // Check if we need to insert a Brand Total row for brands with multiple LCs
                    let startIdx = bIdx;
                    while (startIdx > 0 && brandSpans[startIdx].span === 0) {
                        startIdx--;
                    }
                    const bSpanInfo = brandSpans[startIdx];
                    const isLastOfBrandGroup = bIdx === startIdx + bSpanInfo.span - 1;
                    const hasMultipleLcs = bSpanInfo.span > 1;

                    if ((reportType === 'price' || reportType === 'lc_price' || reportType === 'group') && hasMultipleLcs && isLastOfBrandGroup) {
                        const brandGroup = brands.slice(startIdx, startIdx + bSpanInfo.span);
                        const totalQty = brandGroup.reduce((sum, b) => sum + Math.max(0, b.saleableQuantity || 0), 0);
                        const pktSize = ent.packetSize || 30;
                        const { whole, remainder } = calculatePktRemainderLocal(totalQty, pktSize);

                        const brandTotalRow = [];
                        brandTotalRow.push({ content: '', styles: { lineWidth: 0 } });
                        brandTotalRow.push({
                            content: `${displayBrand} TOTAL`,
                            colSpan: (reportType === 'price' || reportType === 'lc_price') ? 4 : 3,
                            styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248], lineWidth: 0 }
                        });
                        if (showBag) {
                            brandTotalRow.push({
                                content: `${whole}${remainder !== 0 ? ` - ${Math.abs(remainder)} kg` : ''}`,
                                styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] }
                            });
                        }
                        if (showQty) {
                            const bQtyText = reportType === 'lc_price'
                                ? (totalQty / 1000).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                                : Math.round(totalQty).toLocaleString('en-US');
                            brandTotalRow.push({
                                content: bQtyText,
                                styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] }
                            });
                        }

                        brandTotalRow.isBrandTotal = true;
                        boldBottomRowIndices.add(tableRows.length);
                        tableRows.push(brandTotalRow);
                    }
                });

                // --- SUB TOTAL ROW FOR PRODUCT ---
                const subRow = [];
                subRow.push({ content: '', styles: { fillColor: [248, 248, 248], lineWidth: 0 } });
                subRow.push({
                    content: 'SUB TOTAL',
                    colSpan: (reportType === 'price' || reportType === 'lc_price') ? 4 : (reportType === 'group' ? 3 : 2),
                    styles: { fontStyle: 'bold', halign: 'center', fillColor: [248, 248, 248], lineWidth: 0 }
                });

                if (reportType === 'detailed') {
                    let tW = getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).whole, 0);
                    let tR = Math.round(getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).remainder, 0));
                    const pktSizeT = item.packetSize || item.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                    if (pktSizeT > 0 && Math.abs(tR) >= pktSizeT) { const ex = Math.floor(Math.abs(tR) / pktSizeT); tW += tR >= 0 ? ex : -ex; tR = tR % pktSizeT; }
                    if (showBag) subRow.push({ content: `${tW}${tR !== 0 ? ` - ${Math.abs(tR)} kg` : ''}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                    const subOpenQty = getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), 0);
                    if (showQty) subRow.push({ content: Math.round(subOpenQty).toLocaleString('en-US'), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });

                    let sW = getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(parseFloat(ent.saleQuantity) || 0, ent.packetSize).whole, 0);
                    let sR = Math.round(getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(parseFloat(ent.saleQuantity) || 0, ent.packetSize).remainder, 0));
                    if (pktSizeT > 0 && Math.abs(sR) >= pktSizeT) { const ex = Math.floor(Math.abs(sR) / pktSizeT); sW += sR >= 0 ? ex : -ex; sR = sR % pktSizeT; }
                    if (showBag) subRow.push({ content: `${sW}${sR !== 0 ? ` - ${Math.abs(sR)} kg` : ''}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                    if (showQty) subRow.push({ content: Math.round(item.saleQuantity).toLocaleString('en-US'), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                }

                const isSubSaleableMode = reportType === 'price' || reportType === 'lc_price' || reportType === 'group';
                const subQtyField = isSubSaleableMode ? 'saleableQuantity' : 'inHouseQuantity';
                const subSourceBrands = isSubSaleableMode ? (item.brandList || []) : getGroupedBrandList(item.brandList);
                let rW2 = subSourceBrands.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent[subQtyField]) || 0), ent.packetSize).whole, 0);
                let rR2 = Math.round(subSourceBrands.reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent[subQtyField]) || 0), ent.packetSize).remainder, 0));
                const pktSizeR = item.packetSize || item.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                if (pktSizeR > 0 && Math.abs(rR2) >= pktSizeR) { const ex = Math.floor(Math.abs(rR2) / pktSizeR); rW2 += rR2 >= 0 ? ex : -ex; rR2 = rR2 % pktSizeR; }
                if (showBag) subRow.push({ content: `${rW2}${rR2 !== 0 ? ` - ${Math.abs(rR2)} kg` : ''}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                const subQtyVal = subSourceBrands.reduce((sum, ent) => sum + Math.max(0, parseFloat(ent[subQtyField]) || 0), 0);
                if (showQty) {
                    const subQtyText = reportType === 'lc_price'
                        ? (subQtyVal / 1000).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                        : Math.round(subQtyVal).toLocaleString('en-US');
                    subRow.push({ content: subQtyText, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                }

                if (reportType === 'short') {
                    let ordW2 = getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.orderQuantity) || 0), ent.packetSize).whole, 0);
                    let ordR2 = Math.round(getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.orderQuantity) || 0), ent.packetSize).remainder, 0));
                    if (pktSizeR > 0 && Math.abs(ordR2) >= pktSizeR) { const ex = Math.floor(Math.abs(ordR2) / pktSizeR); ordW2 += ordR2 >= 0 ? ex : -ex; ordR2 = ordR2 % pktSizeR; }
                    if (showBag) subRow.push({ content: `${ordW2}${ordR2 !== 0 ? ` - ${Math.abs(ordR2)} kg` : ''}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                    if (showQty) subRow.push({ content: Math.round(item.orderQuantity).toLocaleString('en-US'), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });

                    let salW2 = getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.saleableQuantity) || 0), ent.packetSize).whole, 0);
                    let salR2 = Math.round(getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.saleableQuantity) || 0), ent.packetSize).remainder, 0));
                    if (pktSizeR > 0 && Math.abs(salR2) >= pktSizeR) { const ex = Math.floor(Math.abs(salR2) / pktSizeR); salW2 += salR2 >= 0 ? ex : -ex; salR2 = salR2 % pktSizeR; }
                    if (showBag) subRow.push({ content: `${salW2}${salR2 !== 0 ? ` - ${Math.abs(salR2)} kg` : ''}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                    if (showQty) subRow.push({ content: Math.round(item.saleableQuantity).toLocaleString('en-US'), styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 248, 248] } });
                }

                subRow.isSubTotal = true;
                boldBottomRowIndices.add(tableRows.length);
                tableRows.push(subRow);
            });

            // Per-Warehouse Summary for Table Grand Total
            const whGrandTotalPktStr = (() => {
                let totalWhole = currentStockData.displayRecords.reduce((accWhole, item) => accWhole + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).whole, 0), 0);
                let totalRem = Math.round(currentStockData.displayRecords.reduce((accRem, item) => accRem + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), ent.packetSize).remainder, 0), 0));
                const pktSizeT = currentStockData.displayRecords[0]?.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                if (pktSizeT > 0 && Math.abs(totalRem) >= pktSizeT) { const ex = Math.floor(Math.abs(totalRem) / pktSizeT); totalWhole += totalRem >= 0 ? ex : -ex; totalRem = totalRem % pktSizeT; }
                return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
            })();

            const whInHousePktStr = (() => {
                let totalWhole = currentStockData.displayRecords.reduce((accWhole, item) => accWhole + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.inHouseQuantity) || 0), ent.packetSize).whole, 0), 0);
                let totalRem = Math.round(currentStockData.displayRecords.reduce((accRem, item) => accRem + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.inHouseQuantity) || 0), ent.packetSize).remainder, 0), 0));
                const pktSizeR = currentStockData.displayRecords[0]?.brandList?.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                if (pktSizeR > 0 && Math.abs(totalRem) >= pktSizeR) { const ex = Math.floor(Math.abs(totalRem) / pktSizeR); totalWhole += totalRem >= 0 ? ex : -ex; totalRem = totalRem % pktSizeR; }
                return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
            })();

            const whOrderPktStr = (() => {
                const totalWhole = currentStockData.displayRecords.reduce((accWhole, item) => accWhole + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + Math.max(0, Math.floor(parseFloat(ent.orderPacket) || 0)), 0), 0);
                const totalRem = Math.round(currentStockData.displayRecords.reduce((accRem, item) => accRem + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + Math.max(0, (parseFloat(ent.orderQuantity) || 0)) - (Math.max(0, Math.floor(parseFloat(ent.orderPacket) || 0)) * (parseFloat(ent.packetSize) || 0)), 0), 0));
                return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
            })();
            const totalOrderQty = currentStockData.displayRecords.reduce((sum, item) => sum + (item.orderQuantity || 0), 0);

            const whSaleablePktStr = (() => {
                const allBrands = sortedDisplayRecords.flatMap(it => it.brandList || []);
                let totalWhole = allBrands.reduce((accWhole, ent) => accWhole + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.saleableQuantity) || 0), ent.packetSize).whole, 0);
                let totalRem = Math.round(allBrands.reduce((accRem, ent) => accRem + calculatePktRemainderLocal(Math.max(0, parseFloat(ent.saleableQuantity) || 0), ent.packetSize).remainder, 0));
                const pktSizeR = allBrands.find(b => (b.packetSize || 0) > 0)?.packetSize || 30;
                if (pktSizeR > 0 && Math.abs(totalRem) >= pktSizeR) { const ex = Math.floor(Math.abs(totalRem) / pktSizeR); totalWhole += totalRem >= 0 ? ex : -ex; totalRem = totalRem % pktSizeR; }
                return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
            })();
            const totalSaleableQty = sortedDisplayRecords.flatMap(it => it.brandList || []).reduce((sum, b) => sum + Math.max(0, parseFloat(b.saleableQuantity) || 0), 0);

            const whTotalSalePktStr = (() => {
                const totalWhole = currentStockData.displayRecords.reduce((accWhole, item) => accWhole + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + Math.floor(parseFloat(ent.salePacket) || 0), 0), 0);
                const totalRem = Math.round(currentStockData.displayRecords.reduce((accRem, item) => accRem + getGroupedBrandList(item.brandList).reduce((sum, ent) => sum + (parseFloat(ent.saleQuantity) || 0) - (Math.floor(parseFloat(ent.salePacket) || 0) * (parseFloat(ent.packetSize) || 0)), 0), 0));
                return `${totalWhole}${totalRem !== 0 ? ` - ${Math.abs(totalRem)} kg` : ''}`;
            })();

            // Append Grand Total Row
            const grandTotalRow = [
                { content: 'GRAND TOTAL', colSpan: (reportType === 'price' || reportType === 'lc_price') ? 5 : (reportType === 'group' ? 4 : 3), styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], lineWidth: 0 } } // SL + Product Name + Brand
            ];

            const grandTotalOpeningQty = currentStockData.totalTotalInHouseQty !== undefined
                ? Math.max(0, currentStockData.totalTotalInHouseQty)
                : currentStockData.displayRecords.reduce((sum, item) => sum + getGroupedBrandList(item.brandList).reduce((s, ent) => s + Math.max(0, parseFloat(ent.totalInHouseQuantity) || 0), 0), 0);

            if (reportType === 'detailed') {
                if (showBag) grandTotalRow.push({ content: whGrandTotalPktStr, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showQty) grandTotalRow.push({ content: Math.round(grandTotalOpeningQty).toString(), styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showBag) grandTotalRow.push({ content: whTotalSalePktStr, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showQty) grandTotalRow.push({ content: Math.round(currentStockData.totalSaleQty).toString(), styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
            }

            const isGrandSaleableMode = reportType === 'price' || reportType === 'lc_price' || reportType === 'group';
            const grandInHouseQty = currentStockData.totalInHouseQty !== undefined
                ? Math.max(0, currentStockData.totalInHouseQty)
                : currentStockData.displayRecords.reduce((sum, item) => sum + getGroupedBrandList(item.brandList).reduce((s, ent) => s + Math.max(0, parseFloat(ent.inHouseQuantity) || 0), 0), 0);

            const displayGrandBagStr = isGrandSaleableMode ? whSaleablePktStr : whInHousePktStr;
            const displayGrandQtyVal = isGrandSaleableMode ? totalSaleableQty : grandInHouseQty;

            if (showBag) grandTotalRow.push({ content: displayGrandBagStr, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
            if (showQty) {
                const grandQtyText = reportType === 'lc_price'
                    ? (displayGrandQtyVal / 1000).toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
                    : Math.round(displayGrandQtyVal).toString();
                grandTotalRow.push({ content: grandQtyText, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
            }

            if (reportType === 'short') {
                if (showBag) grandTotalRow.push({ content: whOrderPktStr, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showQty) grandTotalRow.push({ content: Math.round(totalOrderQty).toString(), styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showBag) grandTotalRow.push({ content: whSaleablePktStr, styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
                if (showQty) grandTotalRow.push({ content: Math.round(totalSaleableQty).toString(), styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] } });
            }

            boldBottomRowIndices.add(tableRows.length);
            grandTotalRow.isSubTotal = true;
            tableRows.push(grandTotalRow);

            // --- Table ---
            let pdfHead;
            if (reportType === 'price' || reportType === 'lc_price') {
                const stockColsCount = (showBag ? 1 : 0) + (showQty ? 1 : 0);
                if (stockColsCount > 0) {
                    const topRow = [
                        { content: 'SL', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                        { content: 'PRODUCT NAME', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: 'BRAND', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: 'LC NO', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: reportType === 'lc_price' ? 'LC RATE $' : 'COSTING', rowSpan: 2, styles: { valign: 'middle', halign: 'right' } },
                        { content: 'SALEABLE STOCK', colSpan: stockColsCount, styles: { valign: 'middle', halign: 'center' } }
                    ];
                    const bottomRow = [];
                    if (showBag) bottomRow.push({ content: 'BAG', styles: { halign: 'right' } });
                    if (showQty) bottomRow.push({ content: reportType === 'lc_price' ? 'QTY (TON)' : 'QTY (KG)', styles: { halign: 'right' } });
                    pdfHead = [topRow, bottomRow];
                } else {
                    pdfHead = [['SL', 'PRODUCT NAME', 'BRAND', 'LC NO', reportType === 'lc_price' ? 'LC RATE $' : 'COSTING']];
                }
            } else if (reportType === 'group') {
                const stockColsCount = (showBag ? 1 : 0) + (showQty ? 1 : 0);
                if (stockColsCount > 0) {
                    const topRow = [
                        { content: 'SL', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                        { content: 'PRODUCT NAME', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: 'BRAND', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: 'LC NO', rowSpan: 2, styles: { valign: 'middle', halign: 'left' } },
                        { content: 'SALEABLE STOCK', colSpan: stockColsCount, styles: { valign: 'middle', halign: 'center' } }
                    ];
                    const bottomRow = [];
                    if (showBag) bottomRow.push({ content: 'BAG', styles: { halign: 'right' } });
                    if (showQty) bottomRow.push({ content: 'QTY (KG)', styles: { halign: 'right' } });
                    pdfHead = [topRow, bottomRow];
                } else {
                    pdfHead = [['SL', 'PRODUCT NAME', 'BRAND', 'LC NO']];
                }
            } else if (reportType === 'detailed') {
                const headCols = ['SL', 'PRODUCT NAME', 'BRAND'];
                if (showBag) headCols.push('Opening Stock BAG');
                if (showQty) headCols.push('Opening Stock QTY (KG)');
                if (showBag) headCols.push('SALE BAG');
                if (showQty) headCols.push('SALE QTY (KG)');
                if (showBag) headCols.push('Closing Stock BAG');
                if (showQty) headCols.push('Closing Stock QTY (KG)');
                pdfHead = [headCols];
            } else {
                // short report
                const headCols = ['SL', 'PRODUCT NAME', 'BRAND'];
                if (showBag) headCols.push('Closing BAG');
                if (showQty) headCols.push('Closing QTY (KG)');
                if (showBag) headCols.push('Order BAG');
                if (showQty) headCols.push('Order QTY (KG)');
                if (showBag) headCols.push('Saleable BAG');
                if (showQty) headCols.push('Saleable QTY (KG)');
                pdfHead = [headCols];
            }

            const getColumnStyles = () => {
                if (reportType === 'detailed') {
                    const styles = {
                        0: { cellWidth: 7, halign: 'center', lineWidth: 0 },
                        1: { cellWidth: 28, lineWidth: 0 },
                        2: { cellWidth: 35, lineWidth: 0 }
                    };
                    let colIdx = 3;
                    if (showBag && showQty) {
                        styles[colIdx++] = { cellWidth: 23, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 17.5, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 22, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 17.5, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 23, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 17.5, halign: 'right' };
                    } else if (showBag) {
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                    } else {
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                        styles[colIdx++] = { cellWidth: 35, halign: 'right' };
                    }
                    return styles;
                } else if (reportType === 'price' || reportType === 'lc_price') {
                    const styles = {
                        0: { cellWidth: 7, halign: 'center', lineWidth: 0 },
                        1: { cellWidth: 36, lineWidth: 0 },
                        2: { cellWidth: 44, lineWidth: 0 },
                        3: { cellWidth: 26 },
                        4: { cellWidth: 21, halign: 'right' }
                    };
                    let colIdx = 5;
                    if (showBag) styles[colIdx++] = { cellWidth: 33, halign: 'right' };
                    if (showQty) styles[colIdx++] = { cellWidth: 28, halign: 'right' };
                    return styles;
                } else if (reportType === 'group') {
                    const styles = {
                        0: { cellWidth: 7, halign: 'center', lineWidth: 0 },
                        1: { cellWidth: 46, lineWidth: 0 },
                        2: { cellWidth: 50, lineWidth: 0 },
                        3: { cellWidth: 32 }
                    };
                    let colIdx = 4;
                    if (showBag) styles[colIdx++] = { cellWidth: 33, halign: 'right' };
                    if (showQty) styles[colIdx++] = { cellWidth: 28, halign: 'right' };
                    return styles;
                } else {
                    // short report
                    const hasBothUnits = showBag && showQty;
                    if (hasBothUnits) {
                        return {
                            0: { cellWidth: 7, halign: 'center', lineWidth: 0 },
                            1: { cellWidth: 28, lineWidth: 0 },
                            2: { cellWidth: 36.5, lineWidth: 0 },
                            3: { cellWidth: 24.5, halign: 'right' },
                            4: { cellWidth: 18, halign: 'right' },
                            5: { cellWidth: 24, halign: 'right' },
                            6: { cellWidth: 18, halign: 'right' },
                            7: { cellWidth: 24.5, halign: 'right' },
                            8: { cellWidth: 18.5, halign: 'right' }
                        };
                    } else {
                        return {
                            0: { cellWidth: 7, halign: 'center', lineWidth: 0 },
                            1: { cellWidth: 42, lineWidth: 0 },
                            2: { cellWidth: 46, lineWidth: 0 },
                            3: { cellWidth: 35, halign: 'right' },
                            4: { cellWidth: 35, halign: 'right' },
                            5: { cellWidth: 35, halign: 'right' }
                        };
                    }
                }
            };

            autoTable(doc, {
                startY: yPos + 1,
                head: pdfHead,
                body: tableRows,
                theme: 'plain',
                rowPageBreak: 'auto',
                styles: {
                    fontSize: reportType === 'detailed' ? 8 : ((reportType === 'price' || reportType === 'lc_price' || reportType === 'group') ? 9 : 8.8),
                    cellPadding: reportType === 'detailed' ? 1.2 : 1.3,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'top'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    lineWidth: 0.1,
                    fontSize: 9
                },
                columnStyles: getColumnStyles(),
                margin: { left: 5, right: 5 },
                didParseCell: (data) => {
                    if (data.row.section === 'body') {
                        // Keep SUB TOTAL and Brand Total rows attached to the row above — prevents blank gaps
                        if (data.row.raw && (data.row.raw.isSubTotal || data.row.raw.isBrandTotal)) {
                            data.row.pageBreak = 'avoid';
                        }
                        // Disable default borders for SL, Product/Quality, and Brand columns on subtotal/grand total rows
                        // to prevent vertical lines from cutting through colSpan/spanned cells.
                        if (data.row.raw && (data.row.raw.isSubTotal || data.row.raw.isBrandTotal)) {
                            const maxColIdx = (reportType === 'price' || reportType === 'lc_price') ? 4 : (reportType === 'group' ? 3 : 2);
                            if (data.column.index <= maxColIdx) {
                                data.cell.styles.lineWidth = 0;
                            }
                        }
                    }
                },
                didDrawCell: (data) => {
                    const { cell, row, column } = data;
                    if (row.section !== 'body') return;
                    if (cell.width === 0) return;

                    const isBoundaryRow = boldBottomRowIndices.has(row.index);
                    const isSubTotal = row.raw && (row.raw.isSubTotal || row.raw.isBrandTotal);
                    const isLastRow = row.index === data.table.body.length - 1;

                    if (column.index === 0 || column.index === 1 || column.index === 2) {
                        // Custom redrawing for product name cell if it contains both product name (black) and quality badge (blue)
                        if (column.index === 1 && cell.raw && cell.raw.prodName && cell.raw.qualityName) {
                            const bgFill = (cell.styles && cell.styles.fillColor) ? cell.styles.fillColor : [255, 255, 255];
                            doc.setFillColor(bgFill[0], bgFill[1], bgFill[2]);
                            doc.rect(cell.x + 0.1, cell.y + 0.1, cell.width - 0.2, cell.height - 0.2, 'F');

                            doc.setFont('helvetica', 'bold');
                            doc.setFontSize(cell.styles.fontSize || 8.8);

                            // Line 1: Product Name in BLACK
                            doc.setTextColor(0, 0, 0);
                            doc.text(cell.raw.prodName, cell.x + cell.padding('left'), cell.y + cell.padding('top') + 2.8);

                            // Line 2: Quality Badge in BLUE
                            doc.setTextColor(29, 78, 216);
                            doc.text(cell.raw.qualityName, cell.x + cell.padding('left'), cell.y + cell.padding('top') + 2.8 + 4.2);
                        }

                        // Left vertical line for SL (outer table border)
                        if (column.index === 0) {
                            customLinesToDraw.push({
                                x1: cell.x,
                                y1: cell.y,
                                x2: cell.x,
                                y2: cell.y + cell.height,
                                lineWidth: 0.1
                            });
                        }

                        // Right vertical line (divider)
                        customLinesToDraw.push({
                            x1: cell.x + cell.width,
                            y1: cell.y,
                            x2: cell.x + cell.width,
                            y2: cell.y + cell.height,
                            lineWidth: 0.1
                        });

                        // Bottom horizontal line (only for boundary rows, last row, or the product header row, or end of brand block, or end of quality group)
                        const isProductHeaderRow = cell.raw && cell.raw.styles && cell.raw.styles.fillColor && cell.raw.styles.fillColor[0] === 248;
                        let drawBottom = isBoundaryRow || isLastRow || isProductHeaderRow || qualityEndRowIndices.has(row.index);
                        if (column.index === 2 && !drawBottom) {
                            // Check if next row starts a new brand name or is a subtotal row
                            const nextRow = data.table.body[row.index + 1];
                            const nextCell = nextRow ? nextRow.cells[2] : null;
                            const isNextBrandStart = nextCell && nextCell.text && nextCell.text.join('').trim() !== '';
                            if (isNextBrandStart || (nextRow && nextRow.raw && (nextRow.raw.isSubTotal || nextRow.raw.isBrandTotal))) {
                                drawBottom = true;
                            }
                        }

                        if (drawBottom) {
                            customLinesToDraw.push({
                                x1: cell.x,
                                y1: cell.y + cell.height,
                                x2: cell.x + cell.width,
                                y2: cell.y + cell.height,
                                lineWidth: isSubTotal ? 0.5 : 0.1
                            });
                        }

                        // Top horizontal line (only for subtotal rows or if it's the start of a new product / brand block)
                        let drawTop = isSubTotal;
                        if (column.index === 2) {
                            const isBrandStart = cell.text && cell.text.join('').trim() !== '';
                            if (isBrandStart) drawTop = true;
                        } else {
                            const isProductStart = cell.text && cell.text.join('').trim() !== '';
                            if (isProductStart) drawTop = true;
                        }

                        if (drawTop) {
                            customLinesToDraw.push({
                                x1: cell.x,
                                y1: cell.y,
                                x2: cell.x + cell.width,
                                y2: cell.y,
                                lineWidth: 0.1
                            });
                        }
                    } else {
                        // For other columns (>= 3):
                        // Draw bottom border if it's a boundary row or if it's the product header row
                        const isProductHeaderRow = cell.raw && cell.raw.styles && cell.raw.styles.fillColor && cell.raw.styles.fillColor[0] === 248;
                        if (isBoundaryRow || isProductHeaderRow) {
                            customLinesToDraw.push({
                                x1: cell.x,
                                y1: cell.y + cell.height,
                                x2: cell.x + cell.width,
                                y2: cell.y + cell.height,
                                lineWidth: isSubTotal ? 0.5 : 0.1
                            });
                        }
                    }
                },
                didDrawPage: () => {
                    // Draw all collected custom lines at the end of the page to ensure they are on top
                    if (customLinesToDraw.length > 0) {
                        doc.setDrawColor(0, 0, 0);
                        customLinesToDraw.forEach(line => {
                            doc.setLineWidth(line.lineWidth || 0.1);
                            doc.line(line.x1, line.y1, line.x2, line.y2);
                        });
                        customLinesToDraw.length = 0; // Clear for next page
                    }
                }
            });

            yPos = (doc.lastAutoTable ? doc.lastAutoTable.finalY : yPos) + 5;
        }); // End of warehousesToRender.forEach


        // --- Signature Section ---
        let sigY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : yPos) + 16;
        if (sigY + 15 > pageHeight - 10) {
            doc.addPage();
            sigY = 25;
        }
        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - STOCK REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        const prodName = filters?.productName ? `_${filters.productName}` : '';
        openPdfDocument(doc, `Stock_Report_${reportType}${prodName}`);

    } catch (error) {
        console.error("Stock PDF Generation Error:", error);
        alert(`Failed to generate Stock PDF: ${error.message}`);
    }
};

export const generateWarehouseReportPDF = (displayGroups, filters, totals) => {
    try {
        const doc = new jsPDF();

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0); // Changed from 100 to 0 (Black)
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("WAREHOUSE STOCK REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        doc.setFontSize(10);

        // Left Side: Date Range, Warehouse, Product
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, margin + 25, yPos);

        if (filters.warehouse) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Warehouse:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.warehouse, margin + 25, yPos);
        }

        if (filters.productName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 25, yPos);
        }

        // Right Side: Printed On
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'normal');
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, 55, { align: 'right' });

        const tableRows = [];
        displayGroups.forEach((whGroup, whIdx) => {
            const totalRowsForWarehouse = whGroup.products.reduce((sum, p) => sum + p.brands.length + 1, 0);

            whGroup.products.forEach((pGroup, pIdx) => {
                const hasTotal = true;
                const totalRowsForProduct = pGroup.brands.length + 1;

                pGroup.brands.forEach((brandItem, bIdx) => {
                    const row = [];

                    // SL, Warehouse and Product Name with rowSpan (only in the first row of the group)
                    if (pIdx === 0 && bIdx === 0) {
                        row.push({ content: (whIdx + 1).toString(), rowSpan: totalRowsForWarehouse, styles: { valign: 'top', halign: 'center' } });
                        row.push({ content: whGroup.whName.toUpperCase(), rowSpan: totalRowsForWarehouse, styles: { valign: 'top', fontStyle: 'bold' } });
                    }
                    if (bIdx === 0) {
                        row.push({ content: pGroup.productName, rowSpan: totalRowsForProduct, styles: { fontStyle: 'bold', valign: 'top', textTransform: 'uppercase' } });
                    }

                    // Brand details (Individual row per brand)
                    row.push({ content: (brandItem.brand || '-').toUpperCase(), styles: { valign: 'top' } });
                    row.push({
                        content: (() => {
                            const pkt = parseFloat(brandItem.inhousePkt) || 0;
                            const qty = parseFloat(brandItem.inhouseQty) || 0;
                            const size = parseFloat(brandItem.packetSize || brandItem.size || 0);
                            const whole = Math.floor(pkt);
                            const rem = Math.round(qty - (whole * size));
                            return `${whole.toLocaleString('en-US')}${rem > 0 ? ` - ${rem.toLocaleString('en-US')} kg` : ''}`;
                        })(),
                        styles: { halign: 'right', valign: 'top' }
                    });
                    row.push({ content: `${Math.round(parseFloat(brandItem.inhouseQty) || 0).toLocaleString('en-US')} kg`, styles: { halign: 'right', valign: 'top' } });
                    row.push({
                        content: (() => {
                            const pkt = parseFloat(brandItem.whPkt) || 0;
                            const qty = parseFloat(brandItem.whQty) || 0;
                            const size = parseFloat(brandItem.packetSize || brandItem.size || 0);
                            const whole = Math.floor(pkt);
                            const rem = Math.round(qty - (whole * size));
                            return `${whole.toLocaleString('en-US')}${rem > 0 ? ` - ${rem.toLocaleString('en-US')} kg` : ''}`;
                        })(),
                        styles: { halign: 'right', valign: 'top', fontStyle: 'bold' }
                    });
                    row.push({ content: `${Math.round(parseFloat(brandItem.whQty) || 0).toLocaleString('en-US')} kg`, styles: { halign: 'right', valign: 'top', fontStyle: 'bold' } });

                    tableRows.push(row);
                });

                // Add Sub-total row if product has multiple brands
                if (hasTotal) {
                    tableRows.push([
                        { content: 'SUB TOTAL', styles: { fontStyle: 'bold', halign: 'right', fillColor: [250, 250, 250] }, colSpan: 1 }, // Spanning Brand col
                        {
                            content: (() => {
                                const totalWhole = pGroup.brands.reduce((sum, b) => sum + Math.floor(Math.max(0, parseFloat(b.inhousePkt) || 0)), 0);
                                const totalRem = Math.round(pGroup.brands.reduce((sum, b) => {
                                    const pkt = Math.max(0, parseFloat(b.inhousePkt) || 0);
                                    const qty = Math.max(0, parseFloat(b.inhouseQty) || 0);
                                    const size = parseFloat(b.packetSize || b.size || 0);
                                    return sum + (qty - (Math.floor(pkt) * size));
                                }, 0));
                                return `${totalWhole.toLocaleString('en-IN')}${totalRem > 0 ? ` - ${totalRem.toLocaleString('en-IN')} kg` : ''}`;
                            })(),
                            styles: { halign: 'right', fontStyle: 'bold', fillColor: [250, 250, 250], textColor: [0, 0, 0] }
                        },
                        {
                            content: `${Math.round(pGroup.brands.reduce((sum, b) => sum + Math.max(0, parseFloat(b.inhouseQty) || 0), 0)).toLocaleString('en-US')} kg`,
                            styles: { halign: 'right', fontStyle: 'bold', fillColor: [250, 250, 250] }
                        },
                        {
                            content: (() => {
                                const totalWhole = pGroup.brands.reduce((sum, b) => sum + Math.floor(Math.max(0, parseFloat(b.whPkt) || 0)), 0);
                                const totalRem = Math.round(pGroup.brands.reduce((sum, b) => {
                                    const pkt = Math.max(0, parseFloat(b.whPkt) || 0);
                                    const qty = Math.max(0, parseFloat(b.whQty) || 0);
                                    const size = parseFloat(b.packetSize || b.size || 0);
                                    return sum + (qty - (Math.floor(pkt) * size));
                                }, 0));
                                return `${totalWhole.toLocaleString('en-IN')}${totalRem > 0 ? ` - ${totalRem.toLocaleString('en-IN')} kg` : ''}`;
                            })(),
                            styles: { halign: 'right', fontStyle: 'bold', fillColor: [250, 250, 250], textColor: [0, 0, 0] }
                        },
                        {
                            content: `${Math.round(pGroup.brands.reduce((sum, b) => sum + Math.max(0, parseFloat(b.whQty) || 0), 0)).toLocaleString('en-US')} kg`,
                            styles: { halign: 'right', fontStyle: 'bold', fillColor: [250, 250, 250] }
                        }
                    ]);
                }
            });
        });

        // Add Grand Total Row
        tableRows.push([
            { content: 'GRAND TOTAL', styles: { fontStyle: 'bold', halign: 'right', fillColor: [240, 240, 240] }, colSpan: 4 },
            {
                content: (() => {
                    return `${totals.totalInHouseWhole.toLocaleString('en-US')}${totals.totalInHouseRem > 0 ? ` - ${totals.totalInHouseRem.toLocaleString('en-US')} kg` : ''}`;
                })(),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] }
            },
            { content: `${Math.round(totals.totalInHouseQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            {
                content: (() => {
                    return `${totals.totalWhWhole.toLocaleString('en-IN')}${totals.totalWhRem > 0 ? ` - ${totals.totalWhRem.toLocaleString('en-IN')} kg` : ''}`;
                })(),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] }
            },
            { content: `${Math.round(totals.totalWhQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
        ]);

        // --- Table ---
        autoTable(doc, {
            startY: yPos + 10,
            head: [['SL', 'WAREHOUSE', 'PRODUCT NAME', 'BRAND', 'TOTAL STOCK BAG', 'TOTAL STOCK QTY', 'WAREHOUSE BAG', 'WAREHOUSE QTY']],
            body: tableRows,
            theme: 'plain',
            styles: {
                fontSize: 8,
                cellPadding: 1.2,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },   // SL
                1: { cellWidth: 22 },                     // Warehouse
                2: { cellWidth: 26 },                     // Product Name
                3: { cellWidth: 40 },                     // Brand (reduced from 44)
                4: { cellWidth: 26, halign: 'right' },    // Inhouse Pkt
                5: { cellWidth: 26, halign: 'right' },    // Inhouse Qty
                6: { cellWidth: 27, halign: 'right' },    // Warehouse Pkt
                7: { cellWidth: 27, halign: 'right' }     // Warehouse Qty
            },
            margin: { left: margin, right: margin }
        });

        // --- Footer / Summary ---
        const cardWidth = 64;
        const cardHeight = 22;
        const cardGap = 4;
        const totalCardsWidth = (cardWidth * 2) + cardGap;
        let cardX = (pageWidth - totalCardsWidth) / 2; // Center horizontally

        const footerRequiredHeight = 44;
        let finalY = doc.lastAutoTable.finalY + 6;

        // Avoid page break issues for summary
        if (finalY + footerRequiredHeight > pageHeight - 10) {
            doc.addPage();
            finalY = 15;
        }

        const drawSummaryCard = (x, y, title, pktVal, qtyVal, isBlue = false) => {
            // Main card border and background
            doc.setDrawColor(200);
            doc.setLineWidth(0.2);
            doc.setFillColor(255, 255, 255);
            doc.rect(x, y, cardWidth, cardHeight, 'FD');

            // Header strip
            doc.setFillColor(245, 245, 245);
            doc.rect(x, y, cardWidth, 7, 'F');
            doc.setDrawColor(200, 200, 200);
            doc.line(x, y + 7, x + cardWidth, y + 7);

            // Header text (centered)
            doc.setFontSize(9);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            const titleWidth = doc.getTextWidth(title);
            doc.text(title, x + (cardWidth - titleWidth) / 2, y + 4.8);

            // Row 1: BAG (centered)
            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0); // gray label color
            const pktLabelWidth = doc.getTextWidth("BAG: ");
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0); // blue/black value color
            const pktValStr = pktVal; // Expecting string now
            const pktValWidth = doc.getTextWidth(pktValStr);

            let pktTotalWidth = pktLabelWidth + pktValWidth;
            let pktLineX = x + (cardWidth - pktTotalWidth) / 2;

            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0);
            doc.text("BAG: ", pktLineX, y + 12.5);

            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            doc.text(pktValStr, pktLineX + pktLabelWidth, y + 12.5);

            // Row 2: QTY (centered)
            const qtyStrVal = `${Math.round(qtyVal).toLocaleString('en-US')} kg`;
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0);
            const qtyLabelWidth = doc.getTextWidth("QTY: ");
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            const qtyValWidth = doc.getTextWidth(qtyStrVal);

            let qtyTotalWidth = qtyLabelWidth + qtyValWidth;
            let qtyLineX = x + (cardWidth - qtyTotalWidth) / 2;

            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0);
            doc.text("QTY: ", qtyLineX, y + 18);

            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            doc.text(qtyStrVal, qtyLineX + qtyLabelWidth, y + 18);
        };

        // Card 1: TOTAL INHOUSE STOCK
        drawSummaryCard(cardX, finalY, "TOTAL STOCK", (() => {
            return `${totals.totalInHouseWhole.toLocaleString('en-US')}${totals.totalInHouseRem > 0 ? ` - ${totals.totalInHouseRem.toLocaleString('en-US')} kg` : ''}`;
        })(), totals.totalInHouseQty, false);
        cardX += cardWidth + cardGap;

        // Card 2: WAREHOUSE STOCK
        drawSummaryCard(cardX, finalY, "WAREHOUSE STOCK", (() => {
            return `${totals.totalWhWhole.toLocaleString('en-IN')}${totals.totalWhRem > 0 ? ` - ${totals.totalWhRem.toLocaleString('en-IN')} kg` : ''}`;
        })(), totals.totalWhQty, true);

        // --- Signatures ---
        const sigY = finalY + cardHeight + 12;
        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(0); doc.setDrawColor(0); doc.setLineWidth(0.2);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Finalize
        const whDate = filters?.date || (filters?.startDate ? `${filters.startDate}_to_${filters.endDate || ''}` : '');
        openPdfDocument(doc, `Warehouse_Report${whDate ? '_' + whDate : ''}`);

    } catch (error) {
        console.error("Warehouse PDF Generation Error:", error);
        alert(`Failed to generate Warehouse PDF: ${error.message}`);
    }
};

export const generateSaleInvoicePDF = async (sale, allCustomers = [], docType = 'invoice') => {
    try {
        const isChallan = docType === 'challan';
        const isBorderSale = (sale.invoiceNo || '').startsWith('BS');
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;
        const contentWidth = pageWidth - (margin * 2);

        // --- Calculate Previous Balance Dynamically ---
        let previousBalance = parseFloat(sale.previousBalance || 0);

        let customersList = Array.isArray(allCustomers) && allCustomers.length > 0 ? allCustomers : [];
        if (customersList.length === 0) {
            try {
                const fetched = await api.get('/api/customers');
                if (Array.isArray(fetched)) {
                    customersList = fetched;
                }
            } catch (err) {
                console.warn('Could not fetch customers in generateSaleInvoicePDF:', err);
            }
        }

        const norm = (s) => (s || '').toString().toLowerCase().replace(/m\/s|m\/s\.|[^a-z0-9]/g, '').trim();
        const normPhone = (p) => (p || '').toString().replace(/\D/g, '').slice(-10);
        const isValidPhone = (p) => {
            const clean = (p || '').toString().replace(/\D/g, '');
            if (clean.length < 7) return false;
            if (/^(.)\1+$/.test(clean)) return false; // ignore repeating dummy digits like 0000000000
            if (/^0+$/.test(clean)) return false;
            return true;
        };

        const targetCustId = (sale.customerId || sale.customer?._id || sale.customer?.customerId || '').toString().trim();
        const targetComp = norm(sale.companyName || sale.customerName || sale.party || '');
        const targetCustName = norm(sale.customerName || '');
        const targetPhone = normPhone(sale.contact || sale.phone || '');

        let customer = null;

        // Try to fetch fresh customer directly from backend to avoid stale cache
        if (targetCustId) {
            try {
                const fetchedCust = await api.get(`/api/customers/${targetCustId}`);
                if (fetchedCust && (fetchedCust._id || fetchedCust.customerId)) {
                    customer = fetchedCust;
                }
            } catch (e) {
                // fallback to local list matching
            }
        }

        // 1. Match by Customer ID from list if not fetched yet
        if (!customer && targetCustId) {
            customer = customersList.find(c => (c._id && c._id.toString() === targetCustId) || (c.customerId && c.customerId.toString().toLowerCase() === targetCustId.toLowerCase()));
        }

        // 2. Match by Exact Company Name and Customer Name
        if (!customer && targetComp && targetCustName) {
            customer = customersList.find(c => {
                const cComp = norm(c.companyName || '');
                const cCust = norm(c.customerName || '');
                return (cComp === targetComp && cCust === targetCustName) || (cComp === targetCustName && cCust === targetComp);
            });
        }

        // 3. Match by Exact Company Name or Customer Name
        if (!customer && targetComp) {
            customer = customersList.find(c => {
                const cComp = norm(c.companyName || '');
                const cCust = norm(c.customerName || '');
                return (cComp && cComp === targetComp) || (cCust && cCust === targetComp);
            });
        }

        // 4. Match by Partial Company / Customer Name (at least 3 characters)
        if (!customer && targetComp && targetComp.length >= 3) {
            customer = customersList.find(c => {
                const cComp = norm(c.companyName || '');
                const cCust = norm(c.customerName || '');
                return (cComp && (cComp.includes(targetComp) || targetComp.includes(cComp))) ||
                    (cCust && (cCust.includes(targetComp) || targetComp.includes(cCust)));
            });
        }

        // 5. Match by Valid Phone Number only (avoiding dummy numbers like +8800000000000)
        if (!customer && isValidPhone(sale.contact || sale.phone)) {
            customer = customersList.find(c => isValidPhone(c.phone) && normPhone(c.phone) === targetPhone);
        }

        if (!customer && sale.customer && typeof sale.customer === 'object') {
            customer = sale.customer;
        }

        // If matched from list, refresh its data from API if possible
        if (customer && (customer._id || customer.customerId) && !targetCustId) {
            try {
                const refreshed = await api.get(`/api/customers/${customer._id || customer.customerId}`);
                if (refreshed && (refreshed._id || refreshed.customerId)) {
                    customer = refreshed;
                }
            } catch (e) {
                // keep customer as is
            }
        }

        if (customer) {
            let prList = [];
            let pList = [];
            let salesList = [];
            let returnsList = [];
            try {
                const [prRes, pRes, sRes, rRes] = await Promise.all([
                    api.get('/api/purchase-receives').catch(() => []),
                    api.get('/api/purchases').catch(() => []),
                    api.get('/api/sales').catch(() => []),
                    api.get('/api/returns').catch(() => [])
                ]);
                prList = Array.isArray(prRes) ? prRes : (Array.isArray(prRes?.data) ? prRes.data : []);
                pList = Array.isArray(pRes) ? pRes : (Array.isArray(pRes?.data) ? pRes.data : []);
                salesList = Array.isArray(sRes) ? sRes : (Array.isArray(sRes?.data) ? sRes.data : []);
                returnsList = Array.isArray(rRes) ? rRes : (Array.isArray(rRes?.data) ? rRes.data : []);
            } catch (e) {
                console.warn('Could not fetch records for invoice balance calculation:', e);
            }

            // If the incoming sale object is from the customer ledger / partial history item, enrich with full sale record
            const targetInvNo = (sale.invoiceNo || '').trim().toUpperCase();
            const targetSaleId = (sale._id || sale.id || '').toString().trim();
            const fullSaleRecord = salesList.find(s => {
                const sInv = (s.invoiceNo || '').trim().toUpperCase();
                const sId = (s._id || s.id || '').toString().trim();
                if (targetInvNo && sInv && sInv === targetInvNo) return true;
                if (targetSaleId && sId && sId === targetSaleId) return true;
                return false;
            });

            if (fullSaleRecord) {
                sale = {
                    ...fullSaleRecord,
                    ...sale,
                    items: (fullSaleRecord.items && Array.isArray(fullSaleRecord.items) && fullSaleRecord.items.length > 0)
                        ? fullSaleRecord.items
                        : sale.items,
                    challanNo: fullSaleRecord.challanNo || sale.challanNo || '',
                    truckNo: fullSaleRecord.truckNo || sale.truckNo || '',
                    truck: fullSaleRecord.truck || sale.truck || '',
                    lcNo: fullSaleRecord.lcNo || sale.lcNo || '',
                    address: sale.address || fullSaleRecord.address || '',
                    contact: sale.contact || fullSaleRecord.contact || '',
                    paidAmount: sale.paidAmount !== undefined ? sale.paidAmount : (sale.paid !== undefined ? sale.paid : fullSaleRecord.paidAmount),
                    discount: sale.discount !== undefined ? sale.discount : fullSaleRecord.discount,
                    requestedBy: fullSaleRecord.requestedBy || sale.requestedBy || '',
                    orderRequestedBy: fullSaleRecord.orderRequestedBy || fullSaleRecord.orderCreatedBy || sale.orderRequestedBy || '',
                    approvedBy: fullSaleRecord.approvedBy || fullSaleRecord.acceptedBy || sale.approvedBy || ''
                };
            }

            const cComp = (customer?.companyName || '').trim().toLowerCase();
            const cCust = (customer?.customerName || '').trim().toLowerCase();
            const cCode = (customer?.customerId || '').trim().toLowerCase();
            const cIdStr = (customer?._id || customer?.customerId || '').toString().trim();

            // 1. Matched Purchase Receives
            const matchedPRs = prList.filter(pr => {
                if ((pr.status || '').toLowerCase() === 'requested') return false;
                const prCustId = (pr.customerId || '').toString().trim();
                if (prCustId) {
                    return prCustId === cIdStr || (cCode && prCustId.toLowerCase() === cCode);
                }
                const prComp = (pr.companyName || '').trim().toLowerCase();
                const prSupp = (pr.supplierName || '').trim().toLowerCase();

                if (cComp && prComp && (prComp === cComp || prComp.includes(cComp) || cComp.includes(prComp))) return true;
                if (cComp && prSupp && (prSupp === cComp || prSupp.includes(cComp) || cComp.includes(prSupp))) return true;
                if (cCust && prSupp && (prSupp === cCust || prSupp.includes(cCust) || cCust.includes(prSupp))) {
                    if (!prComp || !cComp || prComp === cComp || prComp.includes(cComp) || cComp.includes(prComp)) return true;
                }
                return false;
            });

            const prEntries = matchedPRs.flatMap(pr => {
                const pNo = pr.purchaseNo || pr.purchaseReceiveNo || 'PUR-0000';
                if (pr.items && Array.isArray(pr.items)) {
                    return pr.items.flatMap(item => {
                        if (item.brandEntries && Array.isArray(item.brandEntries)) {
                            return item.brandEntries.map(b => {
                                const q = parseFloat((b.inHouseQuantity ?? b.inHouseQty ?? b.inhouseQty ?? b.qty) || 0);
                                const r = parseFloat(b.rate || 0);
                                const amt = b.total ? parseFloat(b.total) : (q * r);
                                return {
                                    _id: `${pr._id}-${item.productName}-${b.brand}`,
                                    purchaseNo: pNo,
                                    invoiceNo: pNo,
                                    date: pr.date,
                                    createdAt: pr.createdAt,
                                    product: item.productName || item.product,
                                    brand: b.brand,
                                    quantity: q,
                                    rate: r,
                                    amount: amt,
                                    discount: pr.discount || 0,
                                    paid: pr.paid || pr.paidAmount || 0,
                                    type: 'purchase'
                                };
                            });
                        }
                        const q = parseFloat((item.inHouseQuantity ?? item.inHouseQty ?? item.qty) || 0);
                        const r = parseFloat(item.rate || 0);
                        const amt = item.total ? parseFloat(item.total) : (q * r);
                        return [{
                            _id: `${pr._id}-${item.productName}`,
                            purchaseNo: pNo,
                            invoiceNo: pNo,
                            date: pr.date,
                            createdAt: pr.createdAt,
                            product: item.productName || item.product,
                            brand: item.brand || '-',
                            quantity: q,
                            rate: r,
                            amount: amt,
                            discount: pr.discount || 0,
                            paid: pr.paid || pr.paidAmount || 0,
                            type: 'purchase'
                        }];
                    });
                }
                return [];
            });

            const coveredPurchaseNos = new Set(prEntries.map(e => (e.purchaseNo || '').trim().toUpperCase()));

            // 2. Matched Purchases (excluding those already covered in PR)
            const matchedPurchases = pList.filter(p => {
                if ((p.status || '').toLowerCase() === 'requested') return false;
                const pNo = (p.purchaseNo || p.invoiceNo || '').trim().toUpperCase();
                if (pNo && coveredPurchaseNos.has(pNo)) return false;

                const pCustId = (p.customerId || '').toString().trim();
                if (pCustId) {
                    return pCustId === cIdStr || (cCode && pCustId.toLowerCase() === cCode);
                }

                const pComp = (p.companyName || '').trim().toLowerCase();
                const pSupp = (p.supplierName || '').trim().toLowerCase();
                const pCustName = (p.customerName || '').trim().toLowerCase();

                if (cComp && pComp && (pComp === cComp || pComp.includes(cComp) || cComp.includes(pComp))) return true;
                if (cComp && pSupp && (pSupp === cComp || pSupp.includes(cComp) || cComp.includes(pSupp))) return true;
                if (cCust && pSupp && (pSupp === cCust || pSupp.includes(cCust) || cCust.includes(pSupp))) return true;
                if (cCust && pCustName && (pCustName === cCust || pCustName.includes(cCust) || cCust.includes(pCustName))) return true;
                return false;
            }).flatMap(p => {
                const pNo = p.purchaseNo || p.invoiceNo || 'PUR-0000';
                return [{
                    _id: p._id,
                    purchaseNo: pNo,
                    invoiceNo: pNo,
                    date: p.date,
                    createdAt: p.createdAt,
                    amount: p.totalAmount || p.amount || 0,
                    discount: p.discount || 0,
                    paid: p.paid || p.paidAmount || 0,
                    type: 'purchase'
                }];
            });

            // 3. Matched Sales with Multi-Products and Brand Entries fully expanded
            const salesHistory = [];
            const processedInvoices = new Set();

            salesList.forEach(s => {
                const sType = (s.saleType || '').toLowerCase();
                const sInv = (s.invoiceNo || '').trim().toUpperCase();
                const sOrd = (s.orderNo || '').trim().toUpperCase();
                if (sType === 'order' || sInv.startsWith('ORD') || s.isOrderEntry === true) return;
                if ((s.status || '').toLowerCase() === 'requested' || (s.status || '').toLowerCase() === 'rejected') return;

                const sCustId = (s.customerId || s.customer?._id || s.customer?.customerId || '').toString().trim();
                const sComp = (s.companyName || '').trim().toLowerCase();
                const sCustName = (s.customerName || '').trim().toLowerCase();

                let isMatch = false;
                if (sCustId) {
                    isMatch = Boolean(cIdStr && sCustId === cIdStr) || Boolean(cCode && sCustId.toLowerCase() === cCode);
                } else if (cComp && sComp) {
                    isMatch = Boolean(cComp === sComp || cComp.includes(sComp) || sComp.includes(cComp));
                } else if (cCust && sCustName) {
                    isMatch = Boolean(cCust === sCustName);
                }

                if (isMatch) {
                    if (sInv) processedInvoices.add(sInv);
                    if (sOrd) processedInvoices.add(sOrd);

                    const items = s.items && Array.isArray(s.items) ? s.items : [];
                    const vhMatch = (customer?.salesHistory || []).find(h => {
                        const hInv = (h.invoiceNo || '').trim().toUpperCase();
                        const hOrd = (h.orderNo || '').trim().toUpperCase();
                        return (sInv && (hInv === sInv || hOrd === sInv)) || (sOrd && (hInv === sOrd || hOrd === sOrd));
                    });

                    if (items.length > 0) {
                        items.forEach((product, pIdx) => {
                            const brandEntries = product.brandEntries && Array.isArray(product.brandEntries) ? product.brandEntries : [];
                            if (brandEntries.length > 0) {
                                brandEntries.forEach((entry, eIdx) => {
                                    const isFirstEntry = pIdx === 0 && eIdx === 0;
                                    const rate = parseFloat(entry.unitPrice !== undefined && entry.unitPrice !== null && entry.unitPrice !== '' ? entry.unitPrice : (entry.rate || 0)) || (parseFloat(vhMatch?.rate) || 0);
                                    const qty = parseFloat(entry.originalQuantity) ||
                                        ((parseFloat(entry.quantity) || 0) + (parseFloat(entry.returnQty) || 0)) ||
                                        parseFloat(entry.quantity) ||
                                        parseFloat(vhMatch?.quantity || vhMatch?.qty) || 0;
                                    const isBorderSale = (s.saleType || '').toLowerCase() === 'border' ||
                                        (s.invoiceNo || '').toUpperCase().startsWith('BS') ||
                                        s.isBorderSale === true ||
                                        (customer?.customerType || '').toLowerCase().includes('party') ||
                                        (s.customerType || '').toLowerCase().includes('party');
                                    const activeUOM = (entry.uom || product.uom || s.uom || (isBorderSale ? 'Truck' : 'QTY')).toString().toUpperCase();

                                    let amt = 0;
                                    if (isBorderSale || activeUOM === 'TRUCK') {
                                        amt = parseFloat(entry.originalAmount) ||
                                            parseFloat(entry.totalAmount !== undefined && entry.totalAmount !== null && entry.totalAmount !== '' ? entry.totalAmount : entry.amount) ||
                                            ((parseFloat(entry.truck || s.truck || 1) || 1) * rate) ||
                                            parseFloat(vhMatch?.amount || vhMatch?.totalAmount || 0);
                                    } else if (activeUOM === 'BAG') {
                                        const bagCount = parseFloat(entry.bag || 0) || 0;
                                        amt = (bagCount > 0 && rate > 0)
                                            ? (bagCount * rate)
                                            : (parseFloat(entry.originalAmount) || parseFloat(entry.totalAmount || entry.amount) || parseFloat(vhMatch?.amount || vhMatch?.totalAmount) || 0);
                                    } else {
                                        amt = (qty > 0 && rate > 0)
                                            ? (qty * rate)
                                            : (parseFloat(entry.originalAmount) || parseFloat(entry.totalAmount || entry.amount) || parseFloat(vhMatch?.amount || vhMatch?.totalAmount) || 0);
                                    }
                                    const paid = isFirstEntry ? (parseFloat(s.paidAmount || s.paid) || 0) : 0;
                                    const discount = isFirstEntry ? (parseFloat(s.discount) || 0) : 0;

                                    salesHistory.push({
                                        _id: `${s._id || s.invoiceNo}_${pIdx}_${eIdx}`,
                                        saleId: (s._id || '').toString(),
                                        date: s.date,
                                        createdAt: s.createdAt,
                                        invoiceNo: s.invoiceNo,
                                        orderNo: s.orderNo || '',
                                        lcNo: entry.lcNo || product.lcNo || s.lcNo || '',
                                        product: product.productName || product.product || '',
                                        brand: entry.brand || entry.brandName || product.brand || product.brandName || s.brand || '',
                                        quantity: qty,
                                        truck: entry.truck || s.truck || '',
                                        rate: rate,
                                        amount: amt,
                                        paid: paid,
                                        discount: discount,
                                        type: 'sale'
                                    });
                                });
                            } else {
                                const isFirstEntry = pIdx === 0;
                                const rate = parseFloat(product.unitPrice || product.rate || s.unitPrice || 0) || (parseFloat(vhMatch?.rate) || 0);
                                const qty = parseFloat(product.originalQuantity || s.originalQuantity) ||
                                    ((parseFloat(product.quantity || s.quantity) || 0) + (parseFloat(product.returnQty || s.returnQty) || 0)) ||
                                    parseFloat(product.quantity || s.quantity) ||
                                    parseFloat(vhMatch?.quantity || vhMatch?.qty) || 0;
                                const isBorderSale = (s.saleType || '').toLowerCase() === 'border' ||
                                    (s.invoiceNo || '').toUpperCase().startsWith('BS') ||
                                    s.isBorderSale === true ||
                                    (customer?.customerType || '').toLowerCase().includes('party') ||
                                    (s.customerType || '').toLowerCase().includes('party');
                                const activeUOM = (product.uom || s.uom || (isBorderSale ? 'Truck' : 'QTY')).toString().toUpperCase();

                                let amt = 0;
                                if (isBorderSale || activeUOM === 'TRUCK') {
                                    amt = parseFloat(product.originalAmount || s.originalAmount) ||
                                        parseFloat(product.totalAmount !== undefined && product.totalAmount !== null && product.totalAmount !== '' ? product.totalAmount : (product.amount || s.totalAmount || s.amount)) ||
                                        ((parseFloat(product.truck || s.truck || 1) || 1) * rate) ||
                                        parseFloat(vhMatch?.amount || vhMatch?.totalAmount || 0);
                                } else if (activeUOM === 'BAG') {
                                    const bagCount = parseFloat(product.bag || s.bag || 0) || 0;
                                    amt = (bagCount > 0 && rate > 0)
                                        ? (bagCount * rate)
                                        : (parseFloat(product.originalAmount || s.originalAmount) || parseFloat(product.totalAmount || product.amount || s.totalAmount || s.amount) || parseFloat(vhMatch?.amount || vhMatch?.totalAmount) || 0);
                                } else {
                                    amt = (qty > 0 && rate > 0)
                                        ? (qty * rate)
                                        : (parseFloat(product.originalAmount || s.originalAmount) || parseFloat(product.totalAmount || product.amount || s.totalAmount || s.amount) || parseFloat(vhMatch?.amount || vhMatch?.totalAmount) || 0);
                                }
                                const paid = isFirstEntry ? (parseFloat(s.paidAmount || s.paid) || 0) : 0;
                                const discount = isFirstEntry ? (parseFloat(s.discount) || 0) : 0;

                                salesHistory.push({
                                    _id: `${s._id || s.invoiceNo}_${pIdx}_0`,
                                    saleId: (s._id || '').toString(),
                                    date: s.date,
                                    createdAt: s.createdAt,
                                    invoiceNo: s.invoiceNo,
                                    orderNo: s.orderNo || '',
                                    lcNo: product.lcNo || s.lcNo || '',
                                    product: product.productName || product.product || '',
                                    brand: product.brand || product.brandName || s.brand || '',
                                    quantity: qty,
                                    truck: product.truck || s.truck || '',
                                    rate: rate,
                                    amount: amt,
                                    paid: paid,
                                    discount: discount,
                                    type: 'sale'
                                });
                            }
                        });
                    }
                }
            });

            // Include any legacy sales from customer.salesHistory
            (customer.salesHistory || []).forEach(item => {
                const itemInv = (item.invoiceNo || '').trim().toUpperCase();
                const itemOrd = (item.orderNo || '').trim().toUpperCase();
                if ((itemInv && processedInvoices.has(itemInv)) || (itemOrd && processedInvoices.has(itemOrd))) {
                    return;
                }
                salesHistory.push({
                    ...item,
                    type: 'sale'
                });
            });

            // 4. Returns
            const matchedReturns = returnsList.filter(r => {
                if ((r.status || '').toLowerCase() === 'requested' || (r.status || '').toLowerCase() === 'cancelled') return false;
                const rId = String(r.customerId || '').trim();
                if (rId) {
                    return rId === cIdStr || (cCode && rId.toLowerCase() === cCode);
                }
                const rInv = (r.invoiceNo || '').trim().toUpperCase();
                if (rInv && processedInvoices.has(rInv)) return true;
                const rComp = (r.companyName || '').trim().toLowerCase();
                const rCust = (r.customerName || '').trim().toLowerCase();
                if (cComp && rComp && (rComp === cComp || rComp.includes(cComp) || cComp.includes(rComp))) return true;
                if (cCust && rCust && (rCust === cCust || rCust.includes(cCust) || cCust.includes(rCust))) return true;
                return false;
            }).map(r => ({
                ...r,
                type: 'return',
                amount: parseFloat(r.amount || (parseFloat(r.returnPrice || r.rate || 0) * parseFloat(r.quantity || 0))) || 0
            }));

            // 5. Payments & Payouts
            const pHistory = (customer.paymentHistory || []).filter(h => (h.status || '').toLowerCase() !== 'requested').map(p => ({ ...p, type: 'payment' }));
            const ptcHistory = (customer.payToCustomerHistory || []).filter(h => (h.status || '').toLowerCase() !== 'requested').map(pc => ({ ...pc, type: 'payToCustomer' }));
            const combinedPu = [...prEntries, ...matchedPurchases];

            // 6. Chronologically sorted full customer history
            const allTransactions = [...salesHistory, ...pHistory, ...ptcHistory, ...combinedPu, ...matchedReturns].sort(compareTransactions);

            const currentInv = (sale.invoiceNo || '').trim().toUpperCase();
            const currentOrd = (sale.orderNo || '').trim().toUpperCase();
            const currentId = (sale._id || sale.id || '').toString().trim();

            let currentInvIndex = allTransactions.findIndex(item => {
                const hInv = (item.invoiceNo || '').trim().toUpperCase();
                const hId = (item.saleId || item._id || item.id || '').toString().trim();
                if (currentInv && hInv && hInv === currentInv) return true;
                if (currentId && hId && (hId === currentId || hId.startsWith(currentId + '_'))) return true;
                if ((!currentInv || currentInv.startsWith('ORD')) && currentOrd) {
                    const hOrd = (item.orderNo || '').trim().toUpperCase();
                    if (hInv === currentOrd || (hOrd && hOrd === currentOrd)) return true;
                }
                return false;
            });

            const transactionsBeforeThisInvoice = currentInvIndex !== -1
                ? allTransactions.slice(0, currentInvIndex)
                : allTransactions.filter(item => {
                    const hInv = (item.invoiceNo || '').trim().toUpperCase();
                    const hId = (item.saleId || item._id || item.id || '').toString().trim();
                    if (currentInv && hInv && hInv === currentInv) return false;
                    if (currentId && hId && (hId === currentId || hId.startsWith(currentId + '_'))) return false;

                    const cmp = compareTransactions(item, {
                        date: sale.date,
                        createdAt: sale.createdAt,
                        _id: sale._id,
                        id: sale.id
                    });
                    return cmp < 0;
                });

            let calculatedPrevBalance = parseFloat(customer.openingBalance || 0);
            transactionsBeforeThisInvoice.forEach(item => {
                if (item.type === 'sale') {
                    const amt = parseFloat(item.amount) || 0;
                    const paid = parseFloat(item.paid) || 0;
                    const disc = parseFloat(item.discount) || 0;
                    calculatedPrevBalance += (amt - paid - disc);
                } else if (item.type === 'payment') {
                    const amt = parseFloat(item.amount) || 0;
                    const disc = parseFloat(item.discount) || 0;
                    calculatedPrevBalance -= (amt + disc);
                } else if (item.type === 'payToCustomer') {
                    calculatedPrevBalance += (parseFloat(item.amount) || 0);
                } else if (item.type === 'purchase') {
                    const amt = parseFloat(item.amount || item.totalAmount || 0);
                    const paid = parseFloat(item.paid || item.paidAmount || 0);
                    const disc = parseFloat(item.discount || 0);
                    calculatedPrevBalance -= (amt - paid - disc);
                } else if (item.type === 'return') {
                    const amt = parseFloat(item.amount) || 0;
                    const exp = parseFloat(item.returnExpense || 0);
                    calculatedPrevBalance -= (amt - exp);
                }
            });

            previousBalance = calculatedPrevBalance;
        }

        doc.setFillColor(255, 247, 237);
        doc.circle(0, 0, 35, 'F');
        doc.circle(pageWidth, pageHeight, 45, 'F');
        doc.setFillColor(254, 215, 170);
        doc.circle(0, pageHeight, 30, 'F');

        const { logoImg, watermarkImg } = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                const normal = canvas.toDataURL('image/png');

                const wmCanvas = document.createElement('canvas');
                wmCanvas.width = img.width;
                wmCanvas.height = img.height;
                const wmCtx = wmCanvas.getContext('2d');
                wmCtx.globalAlpha = 0.15;
                wmCtx.drawImage(img, 0, 0);
                const wm = wmCanvas.toDataURL('image/png');

                resolve({ logoImg: normal, watermarkImg: wm });
            };
            img.onerror = () => resolve({ logoImg: null, watermarkImg: null });
            img.src = '/logo.png';
        });

        if (watermarkImg) {
            const wmSize = 95;
            const wmX = (pageWidth - wmSize) / 2;
            const wmY = ((pageHeight - wmSize) / 2) - 20;
            doc.addImage(watermarkImg, 'PNG', wmX, wmY, wmSize, wmSize);
        }

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        y += 8;
        doc.setFontSize(12);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'bold');

        const drawDottedLine = (x1, y1, x2) => {
            doc.setDrawColor(200);
            doc.setLineWidth(0.1);
            doc.setLineDashPattern([0.5, 1], 0);
            doc.line(x1, y1, x2, y1);
            doc.setLineDashPattern([], 0);
        };

        const labelWidth = 40;
        const rightColStart = margin + 105;

        const titleText = isChallan ? "DELIVERY CHALLAN" : "SALES INVOICE";
        const titleBoxWidth = isChallan ? 75 : 70;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - (titleBoxWidth / 2), y - 5, titleBoxWidth, 8, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 0.5, { align: 'center' });

        let custTypeLabel = "General Customer";
        const cType = (customer?.customerType || sale.customerType || "").toLowerCase();
        if (cType.includes("party") || sale.isParty) {
            custTypeLabel = "Party Customer";
        }
        const isParty = custTypeLabel === "Party Customer";

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        const tagTextWidth = doc.getTextWidth(custTypeLabel);
        const tagW = tagTextWidth + 8;
        const tagH = 5.2;
        const tagX = (pageWidth / 2) - (tagW / 2);
        const tagY = y + 5.5;

        if (isParty) {
            doc.setFillColor(254, 243, 199);
            doc.setDrawColor(245, 158, 11);
            doc.setTextColor(180, 83, 9);
        } else {
            doc.setFillColor(239, 246, 255);
            doc.setDrawColor(191, 219, 254);
            doc.setTextColor(29, 78, 216);
        }
        doc.setLineWidth(0.2);
        doc.roundedRect(tagX, tagY, tagW, tagH, 1.5, 1.5, 'FD');
        doc.text(custTypeLabel, pageWidth / 2, tagY + 3.7, { align: 'center' });

        let nextY = tagY + tagH;

        const challanVal = (sale.challanNo || sale.chNo || '').toString().trim();
        if (challanVal) {
            const challanText = `CH. No : ${challanVal}`;
            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            const chTextWidth = doc.getTextWidth(challanText);
            const maxChTagW = pageWidth - (margin * 2) - 20;
            const chW = Math.min(maxChTagW, chTextWidth + 8);
            const chH = 5.2;
            const chX = (pageWidth / 2) - (chW / 2);
            const chY = nextY + 2.2;

            doc.setFillColor(241, 245, 249);
            doc.setDrawColor(148, 163, 184);
            doc.setTextColor(51, 65, 85);
            doc.setLineWidth(0.2);
            doc.roundedRect(chX, chY, chW, chH, 1.5, 1.5, 'FD');
            doc.text(challanText, pageWidth / 2, chY + 3.7, { align: 'center' });
            nextY = chY + chH;
        }

        doc.setTextColor(0, 0, 0);
        doc.setDrawColor(0, 0, 0);

        y = nextY + 8;

        doc.setFont('helvetica', 'bold');
        doc.text(isChallan ? "Challan Date" : "Invoice Date", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.text(formatDate(sale.date), margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.text("Invoice No :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        const invText = sale.invoiceNo || "-";
        doc.text(invText, rightColStart + 24, y);

        const truckVal = (sale.truckNo || sale.truck || '').toString().trim();
        const invTextWidth = doc.getTextWidth(invText);
        const truckInlineStart = rightColStart + 24 + invTextWidth + 4;
        const availInlineWidth = (pageWidth - margin) - (truckInlineStart + 18);
        const truckTextWidth = truckVal ? doc.getTextWidth(truckVal) : 0;
        const fitsOnLine1 = truckVal && (truckTextWidth <= availInlineWidth);

        if (fitsOnLine1) {
            doc.setFont('helvetica', 'bold');
            doc.text("Truck No :", truckInlineStart, y);
            doc.setFont('helvetica', 'normal');
            doc.text(truckVal, truckInlineStart + 18, y);
        }
        drawDottedLine(rightColStart + 24, y + 1, pageWidth - margin);

        y += 12;
        doc.setFont('helvetica', 'bold');
        doc.text("Company Name", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.text(sale.companyName || "-", margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.text("Customer ID :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        const displayCustId = customer?.customerId || (sale.customerId ? sale.customerId.slice(-5).toUpperCase() : "-");
        doc.text(displayCustId, rightColStart + 28, y);
        drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);

        y += 12;
        doc.setFont('helvetica', 'bold');
        doc.text(isChallan ? "Delivery Address" : "Address", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.text(sale.address || "-", margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, pageWidth - margin);

        y += 12;
        doc.setFont('helvetica', 'bold');
        doc.text("Contact No", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.text(sale.contact || "-", margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, rightColStart - 5);

        if (sale.lcNo) {
            doc.setFont('helvetica', 'bold');
            doc.text("LC No :", rightColStart, y);
            doc.setFont('helvetica', 'normal');
            doc.text(sale.lcNo, rightColStart + 28, y);
            drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);
        }

        if (truckVal && !fitsOnLine1) {
            y += 12;
            doc.setFont('helvetica', 'bold');
            doc.text("Truck No", margin, y);
            doc.text(":", margin + labelWidth - 5, y);
            doc.setFont('helvetica', 'normal');
            const splitTrucks = doc.splitTextToSize(truckVal, (pageWidth - margin) - (margin + labelWidth));
            doc.text(splitTrucks, margin + labelWidth, y);
            drawDottedLine(margin + labelWidth, y + 1, pageWidth - margin);
        }

        y += 14;

        const tableRows = [];
        let items = sale.items || [];

        const hasReturns = items.some(item =>
            (parseFloat(item.returnQty) || 0) > 0 ||
            (item.brandEntries && item.brandEntries.some(be => (parseFloat(be.returnQty) || 0) > 0))
        ) || (parseFloat(sale.returnQty) || 0) > 0;

        const prepareRow = (sl, prod, brand, qty, rate, total, retQty = 0, isBagUom = false) => {
            const netQuantity = parseFloat(qty) || 0;
            const returnQuantity = parseFloat(retQty) || 0;
            const purchaseQuantity = netQuantity + returnQuantity;
            const productName = (prod || '').toString().toUpperCase();
            const brandName = (brand || '').toString().toUpperCase();

            let displayRate = parseFloat(rate) || 0;
            let displayTotal = parseFloat(total) || 0;

            if (displayTotal === 0 && displayRate > 0 && netQuantity > 0) {
                displayTotal = netQuantity * displayRate;
            } else if (displayRate === 0 && netQuantity > 0 && displayTotal > 0) {
                displayRate = displayTotal / netQuantity;
            }

            const unitSuffix = isBagUom ? ' BAG' : '';

            if (isChallan) {
                if (hasReturns) {
                    return [
                        sl,
                        productName,
                        brandName,
                        purchaseQuantity.toLocaleString('en-US') + unitSuffix,
                        returnQuantity.toLocaleString('en-US') + unitSuffix,
                        netQuantity.toLocaleString('en-US') + unitSuffix
                    ];
                }
                return [
                    sl,
                    productName,
                    brandName,
                    netQuantity.toLocaleString('en-US') + unitSuffix
                ];
            }

            if (hasReturns) {
                return [
                    sl,
                    productName,
                    brandName,
                    purchaseQuantity.toLocaleString('en-US') + unitSuffix,
                    returnQuantity.toLocaleString('en-US') + unitSuffix,
                    netQuantity.toLocaleString('en-US') + unitSuffix,
                    displayRate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    displayTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                ];
            }

            return [
                sl,
                productName,
                brandName,
                netQuantity.toLocaleString('en-US') + unitSuffix,
                displayRate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                displayTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            ];
        };

        if (items.length === 0 && (sale.productId || sale.productName || sale.product)) {
            const isBag = !isBorderSale && sale.uom === 'BAG';
            const sQty = isBag ? (parseFloat(sale.bag) || 0) : (parseFloat(sale.quantity || sale.qty) || 0);
            const sRate = parseFloat(sale.unitPrice !== undefined && sale.unitPrice !== null && sale.unitPrice !== '' ? sale.unitPrice : (sale.rate || 0)) || 0;
            const sTot = parseFloat(sale.totalAmount !== undefined && sale.totalAmount !== null && sale.totalAmount !== '' ? sale.totalAmount : (sale.amount || 0)) || (sQty * sRate);
            tableRows.push(prepareRow(
                1,
                sale.productName || sale.product || '-',
                isBorderSale ? (sale.truck || '-') : (sale.brand || '-'),
                isBag ? sale.bag : sale.quantity,
                sRate,
                sTot,
                isBag ? (sale.returnBag || 0) : sale.returnQty,
                isBag
            ));
        } else {
            let sl = 1;
            items.forEach((item) => {
                const bEntries = item.brandEntries || [];
                const isBag = !isBorderSale && item.uom === 'BAG';
                if (bEntries.length > 0) {
                    bEntries.forEach((brand) => {
                        const bQty = isBag ? (parseFloat(brand.bag) || 0) : (parseFloat(brand.quantity || brand.qty) || 0);
                        const bRate = parseFloat(brand.unitPrice !== undefined && brand.unitPrice !== null && brand.unitPrice !== '' ? brand.unitPrice : (brand.rate || 0)) || 0;
                        const bTot = parseFloat(brand.totalAmount !== undefined && brand.totalAmount !== null && brand.totalAmount !== '' ? brand.totalAmount : (brand.amount || 0)) || (bQty * bRate);
                        tableRows.push(prepareRow(
                            sl++,
                            item.productName || item.product || '-',
                            isBorderSale ? (brand.truck || '-') : (brand.brand || '-'),
                            isBag ? brand.bag : brand.quantity,
                            bRate,
                            bTot,
                            isBag ? (brand.returnBag || 0) : brand.returnQty,
                            isBag
                        ));
                    });
                } else {
                    const iQty = isBag ? (parseFloat(item.bag) || 0) : (parseFloat(item.quantity || item.qty) || 0);
                    const iRate = parseFloat(item.unitPrice !== undefined && item.unitPrice !== null && item.unitPrice !== '' ? item.unitPrice : (item.rate || 0)) || 0;
                    const iTot = parseFloat(item.totalAmount !== undefined && item.totalAmount !== null && item.totalAmount !== '' ? item.totalAmount : (item.amount || 0)) || (iQty * iRate);
                    tableRows.push(prepareRow(
                        sl++,
                        item.productName || item.product || '-',
                        isBorderSale ? (item.truck || '-') : (item.brand || '-'),
                        isBag ? item.bag : item.quantity,
                        iRate,
                        iTot,
                        isBag ? (item.returnBag || 0) : item.returnQty,
                        isBag
                    ));
                }
            });
        }

        const tableHead = isChallan
            ? (hasReturns
                ? [['SN', 'Product Description', isBorderSale ? 'Truck' : 'Brand', 'Purchase Qty', 'Return Qty', 'Delivered Qty']]
                : [['SN', 'Product Description', isBorderSale ? 'Truck' : 'Brand', 'Quantity']])
            : (hasReturns
                ? [['SN', 'Product Name', isBorderSale ? 'Truck' : 'Brand', 'Purchase', 'Return', 'Net Qty', 'Rate', 'Total Amount']]
                : [['SN', 'Product Name', isBorderSale ? 'Truck' : 'Brand', 'Quantity', 'Rate', 'Total Amount']]);

        const columnStyles = isChallan
            ? (hasReturns
                ? {
                    0: { halign: 'center', cellWidth: 14 },
                    1: { halign: 'left', cellWidth: 48 },
                    2: { halign: isBorderSale ? 'center' : 'left', cellWidth: 48 },
                    3: { halign: 'center', cellWidth: 26 },
                    4: { halign: 'center', cellWidth: 26 },
                    5: { halign: 'center', cellWidth: 28, fontStyle: 'bold' }
                }
                : {
                    0: { halign: 'center', cellWidth: 16 },
                    1: { halign: 'left', cellWidth: 64 },
                    2: { halign: isBorderSale ? 'center' : 'left', cellWidth: 65 },
                    3: { halign: 'center', cellWidth: 45, fontStyle: 'bold' }
                })
            : (hasReturns
                ? {
                    0: { cellWidth: 8 },
                    1: { cellWidth: 35 },
                    2: { cellWidth: 35 },
                    3: { halign: 'center', cellWidth: 20 },
                    4: { halign: 'center', cellWidth: 20 },
                    5: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
                    6: { halign: 'right', cellWidth: 22 },
                    7: { halign: 'right', fontStyle: 'bold' },
                }
                : {
                    0: { halign: 'center', cellWidth: 14 },
                    1: { halign: 'left', cellWidth: 40 },
                    2: { halign: isBorderSale ? 'center' : 'left', cellWidth: 40 },
                    3: { halign: 'center', cellWidth: 25 },
                    4: { halign: 'right', cellWidth: 33 },
                    5: { halign: 'right', cellWidth: 38 }
                });

        autoTable(doc, {
            startY: y,
            head: tableHead,
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 9.5,
                cellPadding: 3,
                textColor: [0, 0, 0],
                lineColor: [226, 232, 240],
                lineWidth: 0.2,
            },
            headStyles: {
                fillColor: [249, 115, 22],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                fontSize: 9,
                halign: 'center',
            },
            columnStyles: columnStyles,
            margin: { left: margin, right: margin },
        });

        let finalY = doc.lastAutoTable.finalY + 10;
        let sumY = finalY;

        if (isChallan) {
            let totalDeliveredQty = 0;
            items.forEach(item => {
                const bEntries = item.brandEntries || [];
                if (bEntries.length > 0) {
                    bEntries.forEach(be => {
                        totalDeliveredQty += parseFloat(item.uom === 'BAG' ? be.bag : be.quantity) || 0;
                    });
                } else {
                    totalDeliveredQty += parseFloat(item.uom === 'BAG' ? item.bag : item.quantity) || 0;
                }
            });
            if (totalDeliveredQty === 0) {
                totalDeliveredQty = parseFloat(sale.quantity || sale.bag || 0);
            }

            const rightBoxW = 55;
            const leftBoxW = contentWidth - rightBoxW - 6;
            const boxH = 16;

            // Left side: Delivery Note Box
            doc.setFillColor(241, 245, 249);
            doc.roundedRect(margin, finalY, leftBoxW, boxH, 3, 3, 'F');
            doc.setFontSize(9.5);
            doc.setTextColor(30, 41, 59);
            doc.setFont('helvetica', 'bold');
            doc.text("DELIVERY & RECEIPT NOTE", margin + 8, finalY + 6);
            doc.setFontSize(8.5);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(71, 85, 105);
            doc.text("Received the goods listed above in sound condition and correct quantity.", margin + 8, finalY + 11.5);

            // Right side: Total Quantity Card
            const rightBoxX = pageWidth - margin - rightBoxW;
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(rightBoxX, finalY, rightBoxW, boxH, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.text("TOTAL QUANTITY", rightBoxX + (rightBoxW / 2), finalY + 5.5, { align: 'center' });
            doc.setFontSize(12);
            doc.text(totalDeliveredQty.toLocaleString('en-US') + (sale.uom === 'BAG' ? ' BAG' : ' KG'), rightBoxX + (rightBoxW / 2), finalY + 12, { align: 'center' });

            doc.setTextColor(0, 0, 0); // reset to black
            sumY = finalY + boxH + 5;
        } else {
            const subtotal = tableRows.reduce((sum, row) => {
                const amtStr = row[row.length - 1].replace(/,/g, '');
                return sum + (parseFloat(amtStr) || 0);
            }, 0);

            const discount = parseFloat(sale.discount || 0);
            const invoiceTotal = subtotal - discount;
            const paidAmount = parseFloat(sale.paidAmount !== undefined && sale.paidAmount !== null && sale.paidAmount !== '' ? sale.paidAmount : (sale.paid || 0));
            const currentBalance = invoiceTotal - paidAmount;
            const totalBalance = currentBalance + previousBalance;

            const boxWidth = contentWidth - 65;
            doc.setFillColor(241, 245, 249);
            doc.roundedRect(margin, finalY, boxWidth, 16, 4, 4, 'F');
            doc.setFontSize(14);
            doc.setTextColor(0, 0, 0);
            doc.setFont('helvetica', 'bold');
            doc.text("TK.   " + invoiceTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), margin + (boxWidth / 2), finalY + 6, { align: 'center' });
            const amountWords = numberToWords(invoiceTotal);
            doc.setFontSize(8.5);
            doc.setFont('helvetica', 'normal');
            doc.text("In Words : " + amountWords, margin + (boxWidth / 2), finalY + 12, { align: 'center' });

            const summaryBoxWidth = 35;
            const summaryX = pageWidth - margin - summaryBoxWidth;
            const rowHeight = 7;
            sumY = finalY;

            const drawSummaryRow = (label, value, isBold = false) => {
                doc.setDrawColor(200);
                doc.setLineWidth(0.1);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.text(label + " :", summaryX - 2, sumY + 4.5, { align: 'right' });

                if (isBold) {
                    doc.setFillColor(249, 115, 22);
                    doc.rect(summaryX, sumY, summaryBoxWidth, rowHeight, 'F');
                } else {
                    doc.setFillColor(255, 255, 255);
                    doc.rect(summaryX, sumY, summaryBoxWidth, rowHeight, 'S');
                }

                doc.setFont('helvetica', isBold ? 'bold' : 'normal');
                doc.setTextColor(isBold ? 255 : 0, isBold ? 255 : 0, isBold ? 255 : 0);
                doc.text(value, summaryX + summaryBoxWidth - 2, sumY + 4.5, { align: 'right' });

                sumY += rowHeight;
                doc.setTextColor(0, 0, 0);
            };

            drawSummaryRow("Discount", discount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
            drawSummaryRow("Invoice Total", invoiceTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
            drawSummaryRow("Truck Fare", paidAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
            drawSummaryRow("Balance", currentBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), true);
            drawSummaryRow("Previous Balance", previousBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
            drawSummaryRow("Total Balance", totalBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), true);
        }

        const sigY = Math.min(pageHeight - 22, Math.max(sumY + 20, finalY + 40));

        let employeesMap = {};
        try {
            const empRes = await api.get('/api/employees').catch(() => []);
            const empList = Array.isArray(empRes) ? empRes : (Array.isArray(empRes?.data) ? empRes.data : []);
            empList.forEach(emp => {
                let d = emp;
                if (emp && emp.data && typeof emp.data === 'object') {
                    d = { ...emp.data, _id: emp._id };
                }
                const empName = (d.name || d.nameEn || d.employeeName || d.username || '').trim();
                if (d.employeeId) employeesMap[d.employeeId.trim()] = empName;
                if (d.username) employeesMap[d.username.trim()] = empName;
                if (d._id) employeesMap[d._id.toString()] = empName;
            });
        } catch (e) {
            console.warn('Could not fetch employees for invoice:', e);
        }

        const getFormattedName = (code, name) => {
            const cleanCode = (code || '').toString().trim();
            const cleanName = (name || '').toString().trim();
            if (cleanName && !cleanName.startsWith('E-') && !cleanName.startsWith('A-') && cleanName !== cleanCode) {
                return cleanName;
            }
            if (cleanCode && employeesMap[cleanCode]) {
                return employeesMap[cleanCode];
            }
            if (cleanName && employeesMap[cleanName]) {
                return employeesMap[cleanName];
            }
            return cleanName || cleanCode || '';
        };

        // Determine Who Created the Order for VERIFIED BY
        let orderCreator = sale.orderCreatedByName || sale.orderCreatedBy || sale.orderRequestedBy || sale.orderRequestedByUsername || sale.order?.requestedBy || sale.order?.createdByName || sale.order?.createdBy || sale.order?.requestedByUsername;

        if (!orderCreator && (sale.orderNo || sale.orderId)) {
            const targetOrdNo = (sale.orderNo || sale.orderId || '').toString().trim().toUpperCase();
            try {
                const salesRes = await api.get('/api/sales').catch(() => []);
                const allSales = Array.isArray(salesRes) ? salesRes : (Array.isArray(salesRes?.data) ? salesRes.data : []);
                const matchedOrder = allSales.find(s => {
                    const sInv = (s.invoiceNo || s.orderNo || '').toString().trim().toUpperCase();
                    return sInv === targetOrdNo;
                });
                if (matchedOrder) {
                    orderCreator = matchedOrder.requestedBy || matchedOrder.requestedByUsername || matchedOrder.createdByName || matchedOrder.createdByUsername || matchedOrder.createdBy || matchedOrder.orderCreatedByName || matchedOrder.orderCreatedBy;
                }
            } catch (e) {
                console.warn('Could not fetch matched order for verified by:', e);
            }
        }

        const preparedByName = getFormattedName(sale.requestedByUsername || sale.createdByUsername, sale.requestedBy || sale.createdByName || sale.createdBy || sale.requestedByUsername || sale.entryBy || "-");
        const verifiedByName = orderCreator
            ? getFormattedName(orderCreator, orderCreator)
            : "-";
        const isApproved = (sale.status || '').toLowerCase() !== 'requested';
        const rawApproved = sale.acceptedBy || sale.approvedByName || sale.approvedBy || sale.acceptedByUsername || sale.approvedByUsername || "";
        const approvedByName = (isApproved && rawApproved) ? getFormattedName(sale.acceptedByUsername || sale.approvedByUsername, rawApproved) : "";

        doc.setDrawColor(180);
        doc.setLineWidth(0.5);
        doc.setTextColor(0, 0, 0); // Guarantee black text for all signature labels & names

        // Signature 1: PREPARED BY
        doc.line(margin, sigY, margin + 40, sigY);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.text(preparedByName || "-", margin + 20, sigY - 2, { align: 'center' });
        doc.setFont('helvetica', 'bold');
        doc.text("PREPARED BY", margin + 20, sigY + 5, { align: 'center' });

        // Signature 2: VERIFIED BY
        doc.line((pageWidth / 2) - 20, sigY, (pageWidth / 2) + 20, sigY);
        doc.setFont('helvetica', 'normal');
        doc.text(verifiedByName || "-", pageWidth / 2, sigY - 2, { align: 'center' });
        doc.setFont('helvetica', 'bold');
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 5, { align: 'center' });

        // Signature 3: AUTHORIZED SIGNATURE
        doc.line(pageWidth - margin - 40, sigY, pageWidth - margin, sigY);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        if (approvedByName) {
            doc.text(approvedByName, pageWidth - margin - 20, sigY - 2, { align: 'center' });
        }
        doc.setFont('helvetica', 'bold');
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - 20, sigY + 5, { align: 'center' });

        const invOrChallan = docType === 'challan'
            ? `Delivery_Challan_${sale.challanNo || sale.invoiceNo || 'Document'}`
            : `Sale_Invoice_${sale.invoiceNo || sale.challanNo || 'Document'}`;
        const partyName = (sale.companyName || customer?.companyName || sale.customerName || '').trim();
        const custSuffix = partyName ? `_${partyName}` : '';
        const formattedInvDate = formatDate(sale.date);
        const dateSuffix = formattedInvDate && formattedInvDate !== '-' ? `_${formattedInvDate}` : '';
        openPdfDocument(doc, `${invOrChallan}${custSuffix}${dateSuffix}`);

    } catch (error) {
        console.error("Invoice PDF Generation Error:", error);
        alert(`Failed to generate Invoice PDF: ${error.message}`);
    }
};

export const generateSaleChallanPDF = async (sale, allCustomers = []) => {
    return generateSaleInvoicePDF(sale, allCustomers, 'challan');
};


export const generateProductHistoryPDF = async (productName, category, activeTab, purchaseData, saleData, summary, filters, damageData = [], transferData = [], canShowRate = true) => {
    try {
        const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 7;
        const isFruitCategory = (category || '').toLowerCase() === 'fruit';

        const parseReportDate = (dateVal) => {
            if (!dateVal) return new Date(0);
            if (dateVal instanceof Date) return dateVal;
            const str = String(dateVal).trim();
            if (!str || str === '-') return new Date(0);

            if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}/.test(str)) {
                const parts = str.split(/[\/\-]/);
                const p1 = parseInt(parts[0], 10);
                const p2 = parseInt(parts[1], 10);
                const year = parseInt(parts[2], 10);

                if (p1 > 12) return new Date(year, p2 - 1, p1);
                if (p2 > 12) return new Date(year, p1 - 1, p2);
                return new Date(year, p2 - 1, p1);
            }

            if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
                const parts = str.split('T')[0].split('-');
                const year = parseInt(parts[0], 10);
                const month = parseInt(parts[1], 10) - 1;
                const day = parseInt(parts[2], 10);
                return new Date(year, month, day);
            }

            const d = new Date(str);
            return isNaN(d.getTime()) ? new Date(0) : d;
        };

        const compareReportHistoryItems = (a, b) => {
            const timeA = parseReportDate(a.date).getTime();
            const timeB = parseReportDate(b.date).getTime();
            if (timeA !== timeB) return timeA - timeB;
            if (a.type === 'purchase' && b.type !== 'purchase') return -1;
            if (a.type !== 'purchase' && b.type === 'purchase') return 1;
            return 0;
        };

        // --- Helper for formatting date ---
        const formatDate = (dateStr) => {
            if (!dateStr) return '-';
            const date = parseReportDate(dateStr);
            if (isNaN(date.getTime()) || date.getTime() === 0) return dateStr;
            const day = String(date.getDate()).padStart(2, '0');
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const year = date.getFullYear();
            return `${day}/${month}/${year}`;
        };

        // Ensure data is sorted ascending by date for reports
        const sortedPurchaseData = [...purchaseData].sort(compareReportHistoryItems);
        const sortedSaleData = [...saleData].sort(compareReportHistoryItems);

        // Load company logo (same as Stock Report / P&L)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = `${activeTab.toUpperCase()} HISTORY - ${productName.toUpperCase()}`;
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        const titleW = Math.max(90, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} — ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters.brand) filterParts.push(`Brand: ${filters.brand}`);
        if (filters.party) filterParts.push(`Party: ${filters.party}`);
        if (filters.lcNo) filterParts.push(`LC: ${filters.lcNo}`);
        if (filters.warehouse) filterParts.push(`Wh: ${filters.warehouse}`);
        const filterText = filterParts.join('   |   ');

        // Center: Date & Filter Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 14, pageWidth - margin * 2 - 50);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        let currentY = y + 8;

        // --- Summary Cards (Before Table) ---
        const cardWidth = 85;
        const cardHeight = 28;
        const cardGap = 16;
        const cardLineHeight = 4.8;

        const showFinancialSummary = canShowRate || activeTab === 'sale';
        const startX = showFinancialSummary ? (pageWidth - (cardWidth * 2 + cardGap)) / 2 : (pageWidth - cardWidth) / 2;
        const leftCardX = startX;
        const rightCardX = startX + cardWidth + cardGap;
        const cardY = currentY;

        // --- Left Card: FINAL CONCLUSION ---
        doc.setFillColor(250, 250, 250);
        doc.setDrawColor(200, 200, 200);
        doc.setLineWidth(0.2);
        doc.roundedRect(leftCardX, cardY, cardWidth, cardHeight, 2, 2, 'FD');

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(130, 130, 130);
        doc.text("FINAL CONCLUSION", leftCardX + 5, cardY + 5);

        doc.setFontSize(8.5);
        let lY = cardY + 10;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(70, 70, 70);
        doc.text("Total Purchase:", leftCardX + 5, lY);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text(`${Math.round(summary.totalQty || 0).toLocaleString('en-US')} kg`, leftCardX + cardWidth - 5, lY, { align: 'right' });

        lY += cardLineHeight;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(70, 70, 70);
        doc.text("Total Short:", leftCardX + 5, lY);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(225, 29, 72);
        doc.text(`${Math.round(summary.totalShortageQty || 0).toLocaleString('en-US')} kg`, leftCardX + cardWidth - 5, lY, { align: 'right' });

        if (activeTab === 'total') {
            lY += cardLineHeight;
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(70, 70, 70);
            doc.text("Total Sale:", leftCardX + 5, lY);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text(`${Math.round(summary.totalSaleQty || 0).toLocaleString('en-US')} kg`, leftCardX + cardWidth - 5, lY, { align: 'right' });
        }

        // InHouse Divider & Row
        doc.setDrawColor(210, 210, 210);
        doc.line(leftCardX + 5, cardY + cardHeight - 6.5, leftCardX + cardWidth - 5, cardY + cardHeight - 6.5);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(37, 99, 235);
        doc.text("INHOUSE:", leftCardX + 5, cardY + cardHeight - 2.5);
        doc.text(`${Math.round(summary.totalInHouseQty || 0).toLocaleString('en-US')} kg`, leftCardX + cardWidth - 5, cardY + cardHeight - 2.5, { align: 'right' });

        // --- Right Card: FINANCIAL SUMMARY ---
        if (showFinancialSummary) {
            doc.setFillColor(245, 248, 255);
            doc.setDrawColor(200, 200, 200);
            doc.roundedRect(rightCardX, cardY, cardWidth, cardHeight, 2, 2, 'FD');

            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(37, 99, 235);
            doc.text("FINANCIAL SUMMARY", rightCardX + 5, cardY + 5);

            doc.setFontSize(8.5);
            let rY = cardY + 11;
            if (canShowRate) {
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(70, 70, 70);
                doc.text("Total Purchase Value:", rightCardX + 5, rY);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(0, 0, 0);
                doc.text(`Tk ${Math.round(summary.totalPurchaseValue || 0).toLocaleString('en-IN')}`, rightCardX + cardWidth - 5, rY, { align: 'right' });

                rY += cardLineHeight + 1.2;
            }

            if (activeTab === 'total' || activeTab === 'sale') {
                doc.setFont('helvetica', 'normal');
                doc.setTextColor(70, 70, 70);
                doc.text("Total Sales Value:", rightCardX + 5, rY);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(37, 99, 235);
                doc.text(`Tk ${Math.round(summary.totalAmount || 0).toLocaleString('en-IN')}`, rightCardX + cardWidth - 5, rY, { align: 'right' });
            }

            if (canShowRate && activeTab === 'total') {
                // Profit / Loss Divider & Row
                doc.setDrawColor(210, 210, 210);
                doc.line(rightCardX + 5, cardY + cardHeight - 6.5, rightCardX + cardWidth - 5, cardY + cardHeight - 6.5);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                const isProfit = (summary.netProfitLoss || 0) >= 0;
                if (isProfit) {
                    doc.setTextColor(5, 150, 105);
                    doc.text("PROFIT:", rightCardX + 5, cardY + cardHeight - 2.5);
                    doc.text(`+Tk ${Math.round(summary.netProfitLoss || 0).toLocaleString('en-IN')}`, rightCardX + cardWidth - 5, cardY + cardHeight - 2.5, { align: 'right' });
                } else {
                    doc.setTextColor(225, 29, 72);
                    doc.text("LOSS:", rightCardX + 5, cardY + cardHeight - 2.5);
                    doc.text(`-Tk ${Math.round(Math.abs(summary.netProfitLoss || 0)).toLocaleString('en-IN')}`, rightCardX + cardWidth - 5, cardY + cardHeight - 2.5, { align: 'right' });
                }
            }
        }

        currentY = cardY + cardHeight + 6;

        if (activeTab === 'total') {
            // --- Unified History Table ---
            // Group purchases by Date/LC/Truck to match UI grouping
            const aggregatedPurchase = Object.values(sortedPurchaseData.reduce((acc, p) => {
                const key = `${p.date}_${p.lcNo}_${p.itemTruck || p.truckNo || ''}`;
                if (!acc[key]) {
                    acc[key] = {
                        ...p,
                        type: 'purchase',
                        itemQty: 0,
                        itemInHouseQty: 0,
                        itemShortageQty: 0,
                        itemTotalValue: 0,
                        brands: {}
                    };
                }

                const pQty = parseFloat(p.itemQty) || 0;
                const pPrice = parseFloat(p.itemPurchasedPrice) || 0;
                const pVal = p.itemTotalValue ? parseFloat(p.itemTotalValue) : (pQty * pPrice);

                acc[key].itemQty += pQty;
                acc[key].itemShortageQty += parseFloat(p.itemShortageQty) || 0;
                acc[key].itemTotalValue = (acc[key].itemTotalValue || 0) + pVal;

                const bKey = (p.itemBrand || '').trim().toLowerCase();
                if (!acc[key].brands[bKey]) {
                    acc[key].brands[bKey] = {
                        qty: parseFloat(p.itemInHouseQty) || 0,
                        stockTableQty: parseFloat(p.inHouseQuantity) || 0
                    };
                    acc[key].itemInHouseQty += acc[key].brands[bKey].qty;
                } else {
                    const additionalStock = parseFloat(p.inHouseQuantity) || 0;
                    acc[key].brands[bKey].qty += additionalStock;
                    acc[key].brands[bKey].stockTableQty += additionalStock;
                    acc[key].itemInHouseQty += additionalStock;
                }

                return acc;
            }, {}));

            const aggregatedSale = Object.values(sortedSaleData.reduce((acc, s) => {
                const key = `${s.date}_${s.invoiceNo}`;
                if (!acc[key]) acc[key] = { ...s, type: 'sale', itemQty: 0, itemTotalValue: 0 };
                const sQty = parseFloat(s.itemQty) || 0;
                const sPrice = parseFloat(s.itemPrice) || 0;
                const sVal = s.itemTotal ? parseFloat(s.itemTotal) : (sQty * sPrice);
                acc[key].itemQty += sQty;
                acc[key].itemTotalValue = (acc[key].itemTotalValue || 0) + sVal;
                return acc;
            }, {}));

            const sortedDamageData = [...(damageData || [])].sort(compareReportHistoryItems);
            const aggregatedDamage = Object.values(sortedDamageData.reduce((acc, d) => {
                const key = `${d.date}_damage_${d.brand || '-'}`;
                if (!acc[key]) acc[key] = { ...d, type: 'damage', itemQty: 0 };
                acc[key].itemQty += parseFloat(d.itemQty || d.quantity) || 0;
                return acc;
            }, {}));

            const sortedTransferData = [...(transferData || [])].sort(compareReportHistoryItems);
            const aggregatedTransfer = Object.values(sortedTransferData.reduce((acc, t) => {
                const key = `${t.date}_transfer_${t._id || t.id || Math.random()}`;
                if (!acc[key]) acc[key] = { ...t, type: 'transfer', itemQty: 0 };
                acc[key].itemQty += parseFloat(t.itemQty || t.whQty) || 0;
                return acc;
            }, {}));

            let currentBalance = 0;
            const currentWh = (filters.warehouse || '').trim().toLowerCase();

            const unifiedData = [...aggregatedPurchase, ...aggregatedSale, ...aggregatedDamage, ...aggregatedTransfer]
                .sort(compareReportHistoryItems)
                .map(item => {
                    if (item.type === 'purchase') {
                        currentBalance += item.itemQty - (item.itemShortageQty || 0);
                    } else if (item.type === 'sale') {
                        currentBalance -= item.itemQty;
                    } else if (item.type === 'damage') {
                        currentBalance -= item.itemQty;
                    } else if (item.type === 'transfer') {
                        const fromWhLower = (item.fromWh || '').trim().toLowerCase();
                        const toWhLower = (item.toWh || '').trim().toLowerCase();
                        const fromMatch = fromWhLower && (fromWhLower === currentWh || fromWhLower.includes(currentWh) || currentWh.includes(fromWhLower));
                        const toMatch = toWhLower && (toWhLower === currentWh || toWhLower.includes(currentWh) || currentWh.includes(toWhLower));

                        if (currentWh) {
                            if (fromMatch && !toMatch) {
                                currentBalance -= item.itemQty;
                            } else if (toMatch && !fromMatch) {
                                currentBalance += item.itemQty;
                            }
                        } else {
                            if (fromWhLower && !toWhLower) {
                                currentBalance -= item.itemQty;
                            } else if (!fromWhLower && toWhLower) {
                                currentBalance += item.itemQty;
                            }
                        }
                    }
                    return { ...item, runningInHouse: currentBalance };
                });

            const totalInHouseQty = summary.totalInHouseQty || 0;

            const purchaseTotals = sortedPurchaseData.reduce((acc, item) => {
                const qty = parseFloat(item.itemQty) || 0;
                const price = parseFloat(item.itemPurchasedPrice) || 0;
                const val = item.itemTotalValue ? parseFloat(item.itemTotalValue) : (qty * price);
                return {
                    qty: acc.qty + qty,
                    totalValue: acc.totalValue + val,
                    inHouse: totalInHouseQty,
                    shortage: acc.shortage + (parseFloat(item.itemShortageQty) || 0)
                };
            }, { qty: 0, totalValue: 0, inHouse: 0, shortage: 0 });

            const saleTotals = sortedSaleData.reduce((acc, sale) => {
                const qty = parseFloat(sale.itemQty) || 0;
                const price = parseFloat(sale.itemPrice) || 0;
                const val = sale.itemTotal ? parseFloat(sale.itemTotal) : (qty * price);
                return {
                    qty: acc.qty + qty,
                    totalValue: acc.totalValue + val
                };
            }, { qty: 0, totalValue: 0 });

            const damageTotals = sortedDamageData.reduce((acc, d) => ({
                qty: acc.qty + (parseFloat(d.itemQty || d.quantity) || 0)
            }), { qty: 0 });

            const unifiedHead = [
                [
                    { content: 'Date', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'LC No', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Exporter', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Invoice', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Party', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Purchase', colSpan: canShowRate ? 3 : 1, styles: { halign: 'center' } },
                    { content: 'Sale', colSpan: 3, styles: { halign: 'center' } },
                    { content: 'InHouse', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Short', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } },
                    { content: 'Damage', rowSpan: 2, styles: { valign: 'middle', halign: 'center' } }
                ],
                [
                    { content: 'QTY', styles: { halign: 'center' } },
                    ...(canShowRate ? [
                        { content: 'Rate', styles: { halign: 'center' } },
                        { content: 'Value', styles: { halign: 'center' } }
                    ] : []),
                    { content: 'QTY', styles: { halign: 'center' } },
                    { content: 'Rate', styles: { halign: 'center' } },
                    { content: 'Value', styles: { halign: 'center' } }
                ]
            ];

            const unifiedBody = unifiedData.map(item => {
                const fromWhLower = (item.fromWh || '').trim().toLowerCase();
                const toWhLower = (item.toWh || '').trim().toLowerCase();
                const fromMatch = fromWhLower && (fromWhLower === currentWh || fromWhLower.includes(currentWh) || currentWh.includes(fromWhLower));
                const toMatch = toWhLower && (toWhLower === currentWh || toWhLower.includes(currentWh) || currentWh.includes(toWhLower));
                const isTransferOut = item.type === 'transfer' && (fromMatch || (!toMatch && fromMatch));
                const isTransferIn = item.type === 'transfer' && (toMatch || (!fromMatch && toMatch));

                let partyText = item.type === 'purchase' ? '-' : (item.companyName || '-');
                if (item.type === 'transfer') {
                    partyText = item.fromWh && item.toWh ? `Transfer (${item.fromWh} -> ${item.toWh})` : 'Transfer';
                }

                const formatRate = (rate) => {
                    if (!rate || isNaN(rate)) return '';
                    const rounded = Math.round(rate * 100) / 100;
                    return rounded.toLocaleString('en-IN', {
                        minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
                        maximumFractionDigits: 2
                    });
                };

                let purchaseQty = '-';
                let purchaseRate = '-';
                let purchaseVal = '-';
                if (item.type === 'purchase') {
                    purchaseQty = `${Math.round(item.itemQty).toLocaleString('en-US')} kg`;
                    const pRate = item.itemQty > 0 ? (item.itemTotalValue / item.itemQty) : (parseFloat(item.itemPurchasedPrice) || 0);
                    purchaseRate = pRate > 0 ? formatRate(pRate) : '-';
                    if (item.itemTotalValue) {
                        purchaseVal = Math.round(item.itemTotalValue).toLocaleString('en-IN');
                    }
                } else if (isTransferIn) {
                    purchaseQty = `${Math.round(item.itemQty).toLocaleString('en-US')} kg`;
                }

                let saleQty = '-';
                let saleRate = '-';
                let saleVal = '-';
                if (item.type === 'sale') {
                    saleQty = `${Math.round(item.itemQty).toLocaleString('en-US')} kg`;
                    const sRate = item.itemQty > 0 ? (item.itemTotalValue / item.itemQty) : (parseFloat(item.itemPrice) || 0);
                    saleRate = sRate > 0 ? formatRate(sRate) : '-';
                    if (item.itemTotalValue) {
                        saleVal = Math.round(item.itemTotalValue).toLocaleString('en-IN');
                    }
                } else if (isTransferOut || (!currentWh && item.type === 'transfer')) {
                    saleQty = `${Math.round(item.itemQty).toLocaleString('en-US')} kg`;
                }

                const row = [
                    formatDate(item.date),
                    item.lcNo && item.lcNo !== '-' ? (item.lcNo.length > 4 ? item.lcNo.slice(-4) : item.lcNo) : '-',
                    item.itemExporter || '-',
                    item.invoiceNo || '-',
                    partyText,
                    purchaseQty
                ];
                if (canShowRate) {
                    row.push(purchaseRate, purchaseVal);
                }
                row.push(
                    saleQty,
                    saleRate,
                    saleVal,
                    `${Math.round(item.runningInHouse).toLocaleString('en-US')} kg`,
                    item.type === 'purchase' ? `${Math.round(item.itemShortageQty || 0).toLocaleString('en-US')} kg` : '-',
                    item.type === 'damage' ? `${Math.round(item.itemQty).toLocaleString('en-US')} kg` : '-'
                );
                return row;
            });

            const formatRate = (rate) => {
                if (!rate || isNaN(rate)) return '';
                const rounded = Math.round(rate * 100) / 100;
                return rounded.toLocaleString('en-IN', {
                    minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
                    maximumFractionDigits: 2
                });
            };

            const purchAvgRate = purchaseTotals.qty > 0 ? (purchaseTotals.totalValue / purchaseTotals.qty) : 0;
            const saleAvgRate = saleTotals.qty > 0 ? (saleTotals.totalValue / saleTotals.qty) : 0;
            const finalInHouse = Math.round(unifiedData[unifiedData.length - 1]?.runningInHouse || 0);

            const unifiedFootRow = [
                { content: 'TOTAL HISTORY', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(purchaseTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold' } }
            ];
            if (canShowRate) {
                unifiedFootRow.push(
                    { content: '-', styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                    { content: purchaseTotals.totalValue ? Math.round(purchaseTotals.totalValue).toLocaleString('en-IN') : '-', styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } }
                );
            }
            unifiedFootRow.push(
                { content: `${Math.round(saleTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: '-', styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                { content: saleTotals.totalValue ? Math.round(saleTotals.totalValue).toLocaleString('en-IN') : '-', styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                { content: `${finalInHouse.toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                { content: `${Math.round(purchaseTotals.shortage).toLocaleString('en-IN')} kg`, styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                { content: `${Math.round(damageTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } }
            );
            const unifiedFoot = [unifiedFootRow];

            const unifiedColumnStyles = canShowRate ? {
                0: { cellWidth: 20, halign: 'center' }, // Date
                1: { cellWidth: 14, halign: 'center' }, // LC No
                2: { cellWidth: 26, halign: 'left', overflow: 'hidden' },   // Exporter
                3: { cellWidth: 28, halign: 'center' }, // Invoice
                4: { cellWidth: 26, halign: 'left', overflow: 'hidden' },   // Party
                5: { cellWidth: 20, halign: 'right' },  // Purchase QTY
                6: { cellWidth: 14, halign: 'right' },  // Purchase Rate
                7: { cellWidth: 23, halign: 'right' },  // Purchase Value
                8: { cellWidth: 20, halign: 'right' },  // Sale QTY
                9: { cellWidth: 14, halign: 'right' },  // Sale Rate
                10: { cellWidth: 23, halign: 'right' }, // Sale Value
                11: { cellWidth: 21, halign: 'right' }, // InHouse
                12: { cellWidth: 17, halign: 'right' }, // Short
                13: { cellWidth: 17, halign: 'right' }  // Damage
            } : {
                0: { cellWidth: 22, halign: 'center' }, // Date
                1: { cellWidth: 16, halign: 'center' }, // LC No
                2: { cellWidth: 36, halign: 'left', overflow: 'hidden' },   // Exporter
                3: { cellWidth: 32, halign: 'center' }, // Invoice
                4: { cellWidth: 36, halign: 'left', overflow: 'hidden' },   // Party
                5: { cellWidth: 24, halign: 'right' },  // Purchase QTY
                6: { cellWidth: 24, halign: 'right' },  // Sale QTY
                7: { cellWidth: 16, halign: 'right' },  // Sale Rate
                8: { cellWidth: 25, halign: 'right' },  // Sale Value
                9: { cellWidth: 22, halign: 'right' },  // InHouse
                10: { cellWidth: 15, halign: 'right' }, // Short
                11: { cellWidth: 15, halign: 'right' }  // Damage
            };

            autoTable(doc, {
                startY: currentY,
                head: unifiedHead,
                body: unifiedBody,
                foot: unifiedFoot,
                theme: 'grid',
                showFoot: 'lastPage',
                styles: { fontSize: 9, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.1, font: 'helvetica', textColor: [0, 0, 0], minCellHeight: 0 },
                headStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'center' },
                footStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', lineWidth: 0.1 },
                bodyStyles: { fontSize: 9 },
                columnStyles: unifiedColumnStyles,
                margin: { left: 7, right: 7 }
            });

        } else if (activeTab === 'purchase') {
            // --- Purchase History Table (Single) ---
            const purchaseTotals = sortedPurchaseData.reduce((acc, item) => {
                const qty = parseFloat(item.itemQty) || 0;
                const price = parseFloat(item.itemPurchasedPrice) || 0;
                return {
                    pkt: acc.pkt + (parseInt(item.itemPacket) || 0),
                    qty: acc.qty + qty,
                    inHouse: acc.inHouse + (parseFloat(item.itemInHouseQty) || 0),
                    shortage: acc.shortage + (parseFloat(item.itemShortageQty) || 0),
                    totalValue: acc.totalValue + (price * qty)
                };
            }, { pkt: 0, qty: 0, inHouse: 0, shortage: 0, totalValue: 0 });

            const purchaseHead = [
                canShowRate
                    ? ['Date', 'LC No', 'Exporter', 'Brand', 'Price', 'Bag', 'LC Qty', 'InHouse', 'Short']
                    : ['Date', 'LC No', 'Exporter', 'Brand', 'Bag', 'LC Qty', 'InHouse', 'Short']
            ];
            const purchaseBody = sortedPurchaseData.map(item => {
                const row = [
                    formatDate(item.date),
                    item.lcNo && item.lcNo !== '-' ? (item.lcNo.length > 4 ? item.lcNo.slice(-4) : item.lcNo) : '-',
                    item.itemExporter || '-',
                    item.itemBrand || '-'
                ];
                if (canShowRate) {
                    row.push(parseFloat(item.itemPurchasedPrice || 0).toLocaleString('en-IN'));
                }
                row.push(
                    parseFloat(item.itemPacket || 0).toLocaleString('en-US'),
                    `${Math.round(parseFloat(item.itemQty || 0)).toLocaleString('en-US')} kg`,
                    `${Math.round(parseFloat(item.itemInHouseQty || 0)).toLocaleString('en-US')} kg`,
                    `${Math.round(parseFloat(item.itemShortageQty || 0)).toLocaleString('en-US')} kg`
                );
                return row;
            });
            const purchaseFootRow = [
                { content: 'TOTAL PURCHASE', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold' } }
            ];
            if (canShowRate) {
                purchaseFootRow.push({
                    content: Math.round(purchaseTotals.totalValue).toLocaleString('en-IN'),
                    styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] }
                });
            }
            purchaseFootRow.push(
                { content: purchaseTotals.pkt.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(purchaseTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: `${Math.round(purchaseTotals.inHouse).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } },
                { content: `${Math.round(purchaseTotals.shortage).toLocaleString('en-IN')} kg`, styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } }
            );
            const purchaseFoot = [purchaseFootRow];

            const purchaseColumnStyles = canShowRate ? {
                0: { cellWidth: 24, halign: 'center' }, // Date
                1: { cellWidth: 24, halign: 'center' }, // LC No
                2: { cellWidth: 45, halign: 'left' },   // Exporter
                3: { cellWidth: 50, halign: 'left' },   // Brand
                4: { cellWidth: 24, halign: 'right' },  // Price
                5: { cellWidth: 20, halign: 'right' },  // Bag
                6: { cellWidth: 30, halign: 'right' },  // LC Qty
                7: { cellWidth: 30, halign: 'right' },  // InHouse
                8: { cellWidth: 30, halign: 'right' }   // Short
            } : {
                0: { cellWidth: 24, halign: 'center' }, // Date
                1: { cellWidth: 24, halign: 'center' }, // LC No
                2: { cellWidth: 55, halign: 'left' },   // Exporter
                3: { cellWidth: 58, halign: 'left' },   // Brand
                4: { cellWidth: 24, halign: 'right' },  // Bag
                5: { cellWidth: 32, halign: 'right' },  // LC Qty
                6: { cellWidth: 33, halign: 'right' },  // InHouse
                7: { cellWidth: 33, halign: 'right' }   // Short
            };

            autoTable(doc, {
                startY: currentY,
                head: purchaseHead,
                body: purchaseBody,
                foot: purchaseFoot,
                theme: 'grid',
                showFoot: 'lastPage',
                styles: { fontSize: 9, cellPadding: 2, lineColor: [0, 0, 0], lineWidth: 0.1, font: 'helvetica', textColor: [0, 0, 0], minCellHeight: 0 },
                headStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'center' },
                footStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', lineWidth: 0.1 },
                bodyStyles: { fontSize: 9 },
                columnStyles: purchaseColumnStyles,
                margin: { left: margin, right: margin }
            });

        } else if (activeTab === 'sale') {
            // --- Sale History Table (Single) ---
            const saleTotals = sortedSaleData.reduce((acc, sale) => ({
                qty: acc.qty + (parseFloat(sale.itemQty) || 0),
                amount: acc.amount + (parseFloat(sale.itemTotal) || 0)
            }), { qty: 0, amount: 0 });

            let saleHead, saleBody, saleFoot, saleColumnStyles;

            if (isFruitCategory) {
                saleHead = [['Date', 'LC No', 'Invoice', 'Company', 'Customer', 'Phone', 'Qty', 'Truck', 'Price', 'Total Price']];
                saleBody = sortedSaleData.map(sale => [
                    formatDate(sale.date),
                    sale.lcNo ? sale.lcNo.slice(-4) : '-',
                    sale.invoiceNo || '-',
                    sale.companyName || '-',
                    sale.customerName || '-',
                    sale.phone || '-',
                    `${sale.itemQty.toLocaleString('en-US')} kg`,
                    sale.itemTruck || '-',
                    sale.itemPrice.toLocaleString('en-IN'),
                    sale.itemTotal.toLocaleString('en-IN')
                ]);
                saleFoot = [[
                    { content: 'TOTAL SALE', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: `${Math.round(saleTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: '-', colSpan: 2, styles: { halign: 'right' } },
                    { content: Math.round(saleTotals.amount).toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } }
                ]];
                saleColumnStyles = {
                    0: { cellWidth: 22, halign: 'center' }, // Date
                    1: { cellWidth: 22, halign: 'center' }, // LC No
                    2: { cellWidth: 22, halign: 'center' }, // Invoice
                    3: { cellWidth: 38, halign: 'left' },   // Company
                    4: { cellWidth: 38, halign: 'left' },   // Customer
                    5: { cellWidth: 28, halign: 'left' },   // Phone
                    6: { cellWidth: 26, halign: 'right' },  // Qty
                    7: { cellWidth: 22, halign: 'center' }, // Truck
                    8: { cellWidth: 25, halign: 'right' },  // Price
                    9: { cellWidth: 34, halign: 'right' }   // Total Price
                };
            } else {
                saleHead = [['Date', 'LC No', 'Invoice', 'Company', 'Brand', 'Bag', 'Qty', 'Price', 'Total Price']];
                saleBody = sortedSaleData.map(sale => [
                    formatDate(sale.date),
                    sale.lcNo ? (sale.lcNo.length > 4 ? sale.lcNo.slice(-4) : sale.lcNo) : '-',
                    sale.invoiceNo || '-',
                    sale.companyName || '-',
                    sale.itemBrand || '-',
                    parseFloat(sale.itemPacket || 0).toLocaleString('en-US'),
                    `${Math.round(parseFloat(sale.itemQty || 0)).toLocaleString('en-US')} kg`,
                    parseFloat(sale.itemPrice || 0).toLocaleString('en-IN'),
                    parseFloat(sale.itemTotal || 0).toLocaleString('en-IN')
                ]);
                saleFoot = [[
                    { content: 'TOTAL SALE', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: `${Math.round(saleTotals.qty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: '-', styles: { halign: 'right' } },
                    { content: Math.round(saleTotals.amount).toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', textColor: [0, 0, 0] } }
                ]];
                saleColumnStyles = {
                    0: { cellWidth: 24, halign: 'center' }, // Date
                    1: { cellWidth: 24, halign: 'center' }, // LC No
                    2: { cellWidth: 24, halign: 'center' }, // Invoice
                    3: { cellWidth: 45, halign: 'left' },   // Company
                    4: { cellWidth: 40, halign: 'left' },   // Brand
                    5: { cellWidth: 24, halign: 'right' },  // Packet
                    6: { cellWidth: 30, halign: 'right' },  // Qty
                    7: { cellWidth: 28, halign: 'right' },  // Price
                    8: { cellWidth: 38, halign: 'right' }   // Total Price
                };
            }

            autoTable(doc, {
                startY: currentY,
                head: saleHead,
                body: saleBody,
                foot: saleFoot,
                theme: 'grid',
                showFoot: 'lastPage',
                styles: { fontSize: 9, cellPadding: 2, lineColor: [0, 0, 0], lineWidth: 0.1, font: 'helvetica', textColor: [0, 0, 0], minCellHeight: 0 },
                headStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'center' },
                footStyles: { fontSize: 9, fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold', lineWidth: 0.1 },
                bodyStyles: { fontSize: 9 },
                columnStyles: saleColumnStyles,
                margin: { left: margin, right: margin }
            });
        }

        // --- Signatures (Directly under table) ---
        let sigY = doc.lastAutoTable.finalY + 20;

        // If signatures won't fit on current page, add a new page
        if (sigY + 20 > pageHeight) {
            doc.addPage();
            sigY = 30; // Start at top of new page
        }

        doc.setDrawColor(0);
        doc.setFontSize(9);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');

        doc.line(margin + 15, sigY, margin + 65, sigY);
        doc.text("PREPARED BY", margin + 40, sigY + 5, { align: 'center' });

        doc.line(pageWidth / 2 - 25, sigY, pageWidth / 2 + 25, sigY);
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - 65, sigY, pageWidth - margin - 15, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - 40, sigY + 5, { align: 'center' });

        openPdfDocument(doc, `Product_History_${productName || 'Product'}_${activeTab || 'All'}`);
    } catch (error) {
        console.error("Product History PDF Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateSalesReportPDF = async (reportData, filters, summary, saleType = 'General', reportTab = 'general', productWiseData = [], productWiseTotals = null, lcWiseData = [], lcWiseTotals = null) => {
    try {
        const isOrderReport = (saleType || '').toUpperCase() === 'ORDER';
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Load company logo (same as Stock Report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (matching Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Report Title
        const reportTitleText = reportTab === 'lc_wise'
            ? 'LC WISE SALES REPORT'
            : reportTab === 'product_wise'
                ? 'PRODUCT WISE SALES REPORT'
                : (saleType || '').toUpperCase() === 'ORDER' ? 'ORDER REPORT' : `${(saleType || '').toUpperCase()} SALES REPORT`;

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 50, y, 100, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(reportTitleText, pageWidth / 2, y + 5, { align: 'center' });

        // --- Info Row ---
        let yPos = y + 12;
        doc.setFontSize(10);
        doc.setTextColor(0, 0, 0);

        // Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        let dateRangeStr = (filters.quickRange === 'all' || (!filters.startDate && !filters.endDate)) ? 'All Time' : `${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`;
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
        doc.text(dateRangeStr, margin + 25, yPos);

        if (filters.companyName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Customer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.companyName, margin + 25, yPos);
        }

        if (filters.lcNo) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 25, yPos);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, y + 12, { align: 'right' });

        if (reportTab === 'lc_wise') {
            const lcList = lcWiseData || [];
            const lcTableRows = [];
            lcList.forEach((item, idx) => {
                const row = [
                    { content: String(idx + 1), styles: { halign: 'center' } },
                    { content: item.lcNo, styles: { halign: 'center', fontStyle: 'bold' } },
                    { content: item.product, styles: { fontStyle: 'bold' } },
                    item.brand || '-',
                    { content: item.pBag > 0 ? Number(item.pBag.toFixed(2)).toLocaleString('en-US') : '-', styles: { halign: 'right' } },
                    { content: item.pQty > 0 ? Number(item.pQty.toFixed(2)).toLocaleString('en-US') : '0', styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: item.sBag > 0 ? Number(item.sBag.toFixed(2)).toLocaleString('en-US') : '-', styles: { halign: 'right' } },
                    { content: item.sQty > 0 ? Number(item.sQty.toFixed(2)).toLocaleString('en-US') : '0', styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: item.rBag > 0 ? Number(item.rBag.toFixed(2)).toLocaleString('en-US') : '0', styles: { halign: 'right', fontStyle: 'bold', textColor: item.rBag < 0 ? [200, 0, 0] : [0, 0, 0] } },
                    { content: item.rQty > 0 ? Number(item.rQty.toFixed(2)).toLocaleString('en-US') : '0', styles: { halign: 'right', fontStyle: 'bold', textColor: item.rQty < 0 ? [200, 0, 0] : [0, 0, 0] } }
                ];
                lcTableRows.push(row);
            });

            const tPBag = lcWiseTotals?.pBag ?? lcList.reduce((s, i) => s + (parseFloat(i.pBag) || 0), 0);
            const tPQty = lcWiseTotals?.pQty ?? lcList.reduce((s, i) => s + (parseFloat(i.pQty) || 0), 0);
            const tSBag = lcWiseTotals?.sBag ?? lcList.reduce((s, i) => s + (parseFloat(i.sBag) || 0), 0);
            const tSQty = lcWiseTotals?.sQty ?? lcList.reduce((s, i) => s + (parseFloat(i.sQty) || 0), 0);
            const tRBag = lcWiseTotals?.rBag ?? lcList.reduce((s, i) => s + (parseFloat(i.rBag) || 0), 0);
            const tRQty = lcWiseTotals?.rQty ?? lcList.reduce((s, i) => s + (parseFloat(i.rQty) || 0), 0);

            const lcFootRow = [[
                { content: 'GRAND TOTAL', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: tPBag > 0 ? Number(tPBag.toFixed(2)).toLocaleString('en-US') : '-', styles: { halign: 'right', fontStyle: 'bold' } },
                { content: Number(tPQty.toFixed(2)).toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: tSBag > 0 ? Number(tSBag.toFixed(2)).toLocaleString('en-US') : '-', styles: { halign: 'right', fontStyle: 'bold' } },
                { content: Number(tSQty.toFixed(2)).toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: Number(tRBag.toFixed(2)).toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold', textColor: tRBag < 0 ? [200, 0, 0] : [0, 0, 0] } },
                { content: Number(tRQty.toFixed(2)).toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold', textColor: tRQty < 0 ? [200, 0, 0] : [0, 0, 0] } }
            ]];

            autoTable(doc, {
                startY: yPos + 10,
                head: [
                    [
                        { content: 'Sl', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                        { content: 'LC No', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                        { content: 'Product', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
                        { content: 'Brand', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
                        { content: 'Purchase', colSpan: 2, styles: { halign: 'center' } },
                        { content: 'Sales', colSpan: 2, styles: { halign: 'center' } },
                        { content: 'Remain', colSpan: 2, styles: { halign: 'center' } }
                    ],
                    [
                        { content: 'Qty in Bag', styles: { halign: 'right' } },
                        { content: 'Qty in KG', styles: { halign: 'right' } },
                        { content: 'Qty in Bags', styles: { halign: 'right' } },
                        { content: 'Qty in KG', styles: { halign: 'right' } },
                        { content: 'Qty in Bags', styles: { halign: 'right' } },
                        { content: 'Qty in KG', styles: { halign: 'right' } }
                    ]
                ],
                body: lcTableRows,
                foot: lcFootRow,
                theme: 'grid',
                showFoot: 'lastPage',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.5,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    valign: 'middle',
                    textColor: [0, 0, 0],
                    overflow: 'linebreak'
                },
                headStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    lineWidth: 0.1,
                    lineColor: [0, 0, 0],
                    fontSize: 9
                },
                footStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    lineWidth: 0.1,
                    lineColor: [0, 0, 0],
                    fontSize: 9
                },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 12 },
                    1: { halign: 'center', cellWidth: 32 },
                    2: { cellWidth: 42 },
                    3: { cellWidth: 42 },
                    4: { halign: 'right', cellWidth: 26 },
                    5: { halign: 'right', cellWidth: 28 },
                    6: { halign: 'right', cellWidth: 26 },
                    7: { halign: 'right', cellWidth: 28 },
                    8: { halign: 'right', cellWidth: 25 },
                    9: { halign: 'right', cellWidth: 26 }
                },
                margin: { left: margin, right: margin }
            });

            let finalY = doc.lastAutoTable.finalY + 15;
            if (finalY + 15 > pageHeight - margin) {
                doc.addPage();
                finalY = margin + 15;
            }

            const sigWidth = 45;
            const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

            doc.setDrawColor(0);
            doc.setLineWidth(0.3);
            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            doc.line(margin, finalY, margin + sigWidth, finalY);
            doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

            doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
            doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

            doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
            doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

            openPdfDocument(doc, `Sales_Summary_Report_${saleType || 'General'}${filters?.date ? '_' + filters.date : ''}`);
            return;
        }

        if (reportTab === 'product_wise') {
            const pList = (productWiseData && productWiseData.length > 0) ? productWiseData : (() => {
                const map = {};
                reportData.forEach(sale => {
                    (sale.flatItems || []).forEach(item => {
                        const prod = (item.productName || '-').trim();
                        const brand = (item.brand || '-').trim();
                        if (!map[prod]) map[prod] = {};
                        if (!map[prod][brand]) {
                            map[prod][brand] = { productName: prod, brand, bag: 0, quantity: 0, total: 0 };
                        }
                        map[prod][brand].bag += (parseFloat(item.bag) || 0);
                        map[prod][brand].quantity += (parseFloat(item.quantity) || 0);
                        map[prod][brand].total += (parseFloat(item.total) || 0);
                    });
                });
                const res = [];
                Object.keys(map).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).forEach(pName => {
                    const bEntries = Object.values(map[pName]).sort((a, b) => a.brand.localeCompare(b.brand, undefined, { sensitivity: 'base' }));
                    bEntries.forEach((entry, bIdx) => {
                        res.push({ ...entry, isFirstInProduct: bIdx === 0, productSpan: bEntries.length });
                    });
                });
                return res;
            })();

            const pTableRows = [];
            let pSl = 1;
            pList.forEach((item) => {
                const row = [];
                row.push({ content: String(pSl++), styles: { halign: 'center' } });
                if (item.isFirstInProduct) {
                    row.push({ content: item.productName, rowSpan: item.productSpan, styles: { fontStyle: 'bold' } });
                }
                row.push(item.brand || '-');
                row.push({ content: item.bag > 0 ? parseFloat(item.bag).toLocaleString('en-US') : '-', styles: { halign: 'right' } });
                row.push({ content: parseFloat(item.quantity || 0).toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } });
                row.push({ content: parseFloat(item.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } });
                pTableRows.push(row);
            });

            const totalBags = productWiseTotals?.totalBags ?? pList.reduce((s, i) => s + (parseFloat(i.bag) || 0), 0);
            const totalQty = productWiseTotals?.totalQty ?? pList.reduce((s, i) => s + (parseFloat(i.quantity) || 0), 0);
            const totalAmount = productWiseTotals?.totalAmount ?? pList.reduce((s, i) => s + (parseFloat(i.total) || 0), 0);

            const pFootRow = [[
                { content: 'GRAND TOTAL', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalBags > 0 ? totalBags.toLocaleString('en-US') : '-', styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]];

            autoTable(doc, {
                startY: yPos + 10,
                head: [['SL', 'Product', 'Brand', 'Bag', 'Qty', 'Amount']],
                body: pTableRows,
                foot: pFootRow,
                theme: 'grid',
                showFoot: 'lastPage',
                styles: {
                    fontSize: 9,
                    cellPadding: 2,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    valign: 'middle',
                    textColor: [0, 0, 0],
                    overflow: 'linebreak'
                },
                headStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    fontSize: 9
                },
                footStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9
                },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 15 },
                    1: { cellWidth: 90 },
                    2: { cellWidth: 65 },
                    3: { halign: 'right', cellWidth: 35 },
                    4: { halign: 'right', cellWidth: 35 },
                    5: { halign: 'right', cellWidth: 47 }
                },
                margin: { left: margin, right: margin }
            });

            // --- Signatures ---
            let finalY = doc.lastAutoTable.finalY + 15;
            if (finalY + 15 > pageHeight - margin) {
                doc.addPage();
                finalY = margin + 15;
            }

            const sigWidth = 45;
            const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

            doc.setDrawColor(0);
            doc.setLineWidth(0.3);
            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            doc.line(margin, finalY, margin + sigWidth, finalY);
            doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

            doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
            doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

            doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
            doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

            openPdfDocument(doc, `Sales_Product_Wise_Report_${saleType || 'General'}${filters?.date ? '_' + filters.date : ''}`);
            return;
        }

        // --- Table --- 
        const tableRows = [];
        let slNum = 1;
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
        sortedReportData.forEach((sale) => {
            // Create flattened list of all entries across all items
            const flatItems = sale.flatItems ? sale.flatItems.map(fItem => ({
                ...fItem,
                price: fItem.price !== undefined && fItem.price !== null ? fItem.price : (fItem.rate || fItem.unitPrice || 0),
                total: fItem.total !== undefined && fItem.total !== null ? fItem.total : (fItem.amount || fItem.totalAmount || (parseFloat(fItem.quantity || 0) * parseFloat(fItem.price || fItem.rate || 0))),
                bag: fItem.bag !== undefined ? fItem.bag : 0,
                uom: fItem.uom || 'QTY'
            })) : (sale.items || []).flatMap(item => {
                const entries = (item.brandEntries && item.brandEntries.length > 0)
                    ? item.brandEntries
                    : [{ brandName: item.brand || '-', quantity: item.quantity, bag: item.bag, rate: item.rate || item.unitPrice || item.price, amount: item.amount || item.totalAmount || item.total, uom: item.uom }];

                return entries.map((entry, subIdx) => {
                    const qty = parseFloat(entry.quantity || item.quantity || 0);
                    const prc = entry.unitPrice !== undefined && entry.unitPrice !== '' && entry.unitPrice !== null ? parseFloat(entry.unitPrice) : parseFloat(entry.rate || entry.price || item.unitPrice || item.rate || item.price || 0);
                    const tot = entry.totalAmount !== undefined && entry.totalAmount !== '' && entry.totalAmount !== null ? parseFloat(entry.totalAmount) : (entry.amount !== undefined ? parseFloat(entry.amount) : (entry.total !== undefined ? parseFloat(entry.total) : (item.totalAmount || item.amount || item.total || (qty * prc))));

                    return {
                        productName: item.productName || item.product || '-',
                        brand: entry.brandName || entry.brand || item.brand || '-',
                        quantity: qty,
                        bag: entry.bag || item.bag || 0,
                        truck: entry.truck || sale.truck || '-',
                        price: prc,
                        total: tot,
                        lcNo: entry.lcNo || entry.lcNumber || item.lcNo || item.lcNumber || sale.lcNo || sale.lcNumber || '-',
                        uom: entry.uom || item.uom || 'QTY',
                        isFirstInProduct: subIdx === 0,
                        productSpan: entries.length
                    };
                });
            });

            // If no items, fallback to sale level
            if (flatItems.length === 0) {
                const qty = parseFloat(sale.quantity || 0);
                const prc = parseFloat(sale.rate || sale.unitPrice || sale.price || 0);
                const tot = parseFloat(sale.amount || sale.totalAmount || sale.total || (qty * prc));
                flatItems.push({
                    productName: sale.productName || '-',
                    brand: sale.brand || '-',
                    quantity: qty,
                    bag: sale.bag || 0,
                    price: prc,
                    total: tot,
                    lcNo: sale.lcNo || sale.lcNumber || '-',
                    uom: sale.uom || 'QTY',
                    isFirstInProduct: true,
                    productSpan: 1
                });
            }

            flatItems.forEach((item, idx) => {
                const row = [];

                if (isOrderReport) {
                    if (idx === 0) {
                        row.push({ content: (slNum++).toString(), rowSpan: flatItems.length, styles: { halign: 'center' } });
                        row.push({ content: formatDate(sale.date), rowSpan: flatItems.length, styles: { halign: 'center' } });
                        row.push({ content: (sale.orderNo || sale.invoiceNo || '-'), rowSpan: flatItems.length, styles: { halign: 'center' } });
                        row.push({ content: (sale.companyName || sale.customerName || '-'), rowSpan: flatItems.length });
                        row.push({ content: (sale.location || sale.address || sale.customerAddress || '-'), rowSpan: flatItems.length });
                    }
                    row.push(item.warehouseName || item.warehouse || sale.warehouse || '-');
                    row.push(item.productName || '-');
                    row.push(item.brand || '-');
                    row.push({ content: parseFloat(item.quantity || 0).toLocaleString('en-US'), styles: { halign: 'right' } });
                    row.push({ content: parseFloat(item.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right' } });
                    row.push({ content: parseFloat(item.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right' } });
                    if (idx === 0) {
                        row.push({ content: (sale.remark || sale.remarks || sale.notes || sale.note || '-'), rowSpan: flatItems.length });
                    }
                    tableRows.push(row);
                    return;
                }

                if (idx === 0) {
                    row.push({ content: (slNum++).toString(), rowSpan: flatItems.length, styles: { halign: 'center' } });
                    row.push({ content: formatDate(sale.date), rowSpan: flatItems.length, styles: { halign: 'center' } });
                }

                if (item.isFirstInProduct) {
                    const formattedLcNo = item.lcNo && item.lcNo !== '-' ? (item.lcNo.length > 5 ? item.lcNo.slice(-5) : item.lcNo) : '-';
                    row.push({ content: formattedLcNo, rowSpan: item.productSpan, styles: { halign: 'center' } });
                }

                if (saleType !== 'Border' && idx === 0) {
                    row.push({ content: (sale.challanNo || '-'), rowSpan: flatItems.length, styles: { halign: 'center' } });
                    row.push({ content: (sale.truckNo || '-'), rowSpan: flatItems.length, styles: { halign: 'center' } });
                }

                if (idx === 0) {
                    if (saleType !== 'Border') {
                        row.push({ content: (sale.invoiceNo || sale.orderNo || '-'), rowSpan: flatItems.length, styles: { halign: 'center' } });
                    }

                    if (saleType === 'Border') {
                        row.push({ content: (sale.importer || '-'), rowSpan: flatItems.length });
                        row.push({ content: (sale.port || '-'), rowSpan: flatItems.length });
                        row.push({ content: (sale.indianCnF || '-'), rowSpan: flatItems.length });
                        row.push({ content: (sale.bdCnf || '-'), rowSpan: flatItems.length });
                        row.push({ content: (sale.companyName || sale.customerName || '-'), rowSpan: flatItems.length });
                    } else {
                        row.push({ content: (sale.companyName || '-'), rowSpan: flatItems.length });
                    }
                }

                if (item.isFirstInProduct) {
                    row.push({ content: item.productName, rowSpan: item.productSpan });
                }

                if (saleType !== 'Border') {
                    row.push(item.brand);
                }

                if (saleType !== 'Border' && item.uom === 'BAG') {
                    row.push(parseFloat(item.bag).toLocaleString('en-US') + ' Bag');
                } else {
                    row.push(parseFloat(item.quantity).toLocaleString('en-US') + (saleType === 'Border' ? '' : ' kg'));
                }

                if (saleType === 'Border') {
                    row.push(item.truck || sale.truck || '-');
                }

                row.push(saleType === 'Border'
                    ? (parseFloat(item.price) || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                    : (parseFloat(item.price) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
                row.push(saleType === 'Border'
                    ? (parseFloat(item.total) || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                    : (parseFloat(item.total) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

                if (saleType !== 'Border' && idx === 0) {
                    row.push({ content: (parseFloat(sale.paidAmount || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), rowSpan: flatItems.length, styles: { halign: 'right' } });
                    row.push({ content: ((parseFloat(sale.totalAmount || 0) - parseFloat(sale.paidAmount || 0))).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), rowSpan: flatItems.length, styles: { halign: 'right' } });
                }

                tableRows.push(row);
            });
        });

        const totalTrucks = saleType === 'Border' ? reportData.reduce((sum, sale) => {
            const items = sale.items || [];
            const truckTotal = items.reduce((iSum, item) => {
                const brandEntries = item.brandEntries || [];
                return iSum + brandEntries.reduce((bSum, entry) => bSum + (parseFloat(entry.truck) || 0), 0);
            }, 0);
            return sum + (items.length > 0 ? truckTotal : (parseFloat(sale.truck) || 0));
        }, 0) : 0;

        const totalDiscount = reportData.reduce((sum, s) => sum + (parseFloat(s.discount) || 0), 0);

        const headRow = isOrderReport
            ? [['SL', 'Date', 'Order No', 'Company', 'Location', 'Warehouse', 'Product', 'Brand', 'Qty', 'Price', 'Total', 'Remark']]
            : saleType === 'Border'
                ? [['SL', 'Date', 'LC No', 'Importer', 'Port', 'IND C&F', 'BD C&F', 'Party Name', 'Product', 'Qty', 'Truck', 'Price', 'Total']]
                : [['SL', 'Date', 'LC No', 'CH No', 'Truck No', 'Invoice', 'Company', 'Product', 'Brand', 'Qty', 'Price', 'Total', 'Truck Fare', 'Balance']];

        const footRow = isOrderReport ? [[
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: summary.totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'right' } },
            { content: summary.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'center' } }
        ]] : [[
            { content: 'GRAND TOTAL', colSpan: 9, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: saleType === 'Border' ? summary.totalQty.toLocaleString('en-US') : (summary.totalQty.toLocaleString('en-US') + ' kg'), styles: { halign: 'right', fontStyle: 'bold' } },
            { content: saleType === 'Border' ? totalTrucks.toLocaleString('en-US') : '', styles: { halign: 'center', fontStyle: 'bold' } },
            ...(saleType === 'Border' ? [
                { content: '', styles: { halign: 'right', fontStyle: 'bold' } }
            ] : []),
            { content: saleType === 'Border' ? summary.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : summary.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
            ...(saleType === 'Border' ? [] : [
                { content: summary.totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: (summary.totalAmount - summary.totalPaid).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ])
        ]];

        autoTable(doc, {
            startY: yPos + 10,
            head: headRow,
            body: tableRows,
            foot: footRow,
            theme: 'grid',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9,
                cellPadding: 1,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle',
                textColor: [0, 0, 0],
                overflow: 'linebreak'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                fontStyle: 'bold',
                halign: 'center'
            },
            footStyles: {
                fillColor: [240, 240, 240],
                fontStyle: 'bold'
            },
            columnStyles: isOrderReport ? {
                0: { cellWidth: 8, halign: 'center' },     // SL
                1: { cellWidth: 20, halign: 'center' },     // Date
                2: { cellWidth: 20, halign: 'center' },     // Order No
                3: { cellWidth: 36, overflow: 'linebreak' },// Company
                4: { cellWidth: 27, overflow: 'linebreak' },// Location
                5: { cellWidth: 20, overflow: 'linebreak' },// Warehouse
                6: { cellWidth: 25, overflow: 'linebreak' },// Product
                7: { cellWidth: 32, overflow: 'linebreak' },// Brand
                8: { cellWidth: 20, halign: 'right' },      // Qty
                9: { cellWidth: 18, halign: 'right' },      // Price
                10: { cellWidth: 26, halign: 'right' },     // Total
                11: { cellWidth: 32, overflow: 'linebreak' } // Remark
            } : saleType === 'Border' ? {
                0: { cellWidth: 10, halign: 'center' },     // SL
                1: { cellWidth: 20, halign: 'center' },    // Date
                2: { cellWidth: 25, halign: 'center' },    // LC No
                3: { cellWidth: 30, overflow: 'linebreak' },// Importer
                4: { cellWidth: 20, overflow: 'linebreak' },// Port
                5: { cellWidth: 26, overflow: 'linebreak' },// IND C&F
                6: { cellWidth: 26, overflow: 'linebreak' },// BD C&F
                7: { cellWidth: 35, overflow: 'linebreak' },// Party Name
                8: { cellWidth: 18, overflow: 'linebreak' },// Product
                9: { cellWidth: 22, halign: 'right' },     // Qty
                10: { cellWidth: 12, halign: 'center' },   // Truck
                11: { cellWidth: 18, halign: 'right' },    // Price
                12: { cellWidth: 24, halign: 'right' }     // Total
            } : {
                0: { cellWidth: 8, halign: 'center' },     // SL
                1: { cellWidth: 18, halign: 'center' },    // Date
                2: { cellWidth: 14, halign: 'center' },    // LC No
                3: { cellWidth: 15, halign: 'center', overflow: 'linebreak' }, // Challan No
                4: { cellWidth: 23, halign: 'center', overflow: 'linebreak' }, // Truck No
                5: { cellWidth: 17, halign: 'center' },    // Invoice
                6: { cellWidth: 31, overflow: 'overflow' },// Company
                7: { cellWidth: 24, overflow: 'overflow' },// Product
                8: { cellWidth: 30, overflow: 'overflow' },// Brand
                9: { cellWidth: 20, halign: 'right' },     // Qty
                10: { cellWidth: 14, halign: 'right' },    // Price
                11: { cellWidth: 24, halign: 'right' },    // Total
                12: { cellWidth: 20, halign: 'right' },    // Truck Fare
                13: { cellWidth: 28, halign: 'right' }     // Balance
            },
            margin: { left: margin, right: margin }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 15;
        if (finalY + 15 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 15;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineWidth(0.3);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `Sales_Report_${saleType || 'General'}_${reportTab || 'All'}${filters?.date ? '_' + filters.date : ''}`);
    } catch (error) {
        console.error("Sales PDF Generation Error:", error);
        alert(`Failed to generate Sales PDF: ${error.message}`);
    }
};


export const generateCustomerReportPDF = async (
    customers,
    typeFilter,
    grandTotalDue,
    dateStr,
    purchasesList = [],
    salesRecords = [],
    purchaseReceivesList = [],
    asOfDate = null,
    stockList = [],
    returnsList = []
) => {
    try {
        const doc = new jsPDF();

        const computeDue = (customer) => {
            return computeCustomerBalance(customer, { salesRecords, purchasesList, purchaseReceivesList, stockList, asOfDate, returnsList });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Filter out customers with zero balance, sorted in alphabetical ascending order
        const displayCustomers = customers.filter(c => {
            const due = computeDue(c);
            return Math.abs(Math.round(due) || 0) > 0;
        }).sort((a, b) => {
            const nameA = (a.companyName || a.customerName || '').trim().toLowerCase();
            const nameB = (b.companyName || b.customerName || '').trim().toLowerCase();
            return nameA.localeCompare(nameB, undefined, { sensitivity: 'base' });
        });

        // Load company logo (same as Stock Report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (matching Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 19;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 40, y, 80, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("CUSTOMER REPORT", pageWidth / 2, y + 5, { align: 'center' });

        // --- Info Row ---
        let yPos = y + 11;
        doc.setFontSize(9);

        if (typeFilter && typeFilter !== 'All Customer') {
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text("Customer Type:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(typeFilter, margin + 26, yPos);
            yPos += 5;
        }

        if (asOfDate) {
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text("Balance As Of:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(formatDate(asOfDate), margin + 26, yPos);
            yPos += 5;
        }

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Total Records:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(displayCustomers.length.toString(), margin + 26, yPos);

        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, y + 11, { align: 'right' });

        const getLastTransDay = (customer) => {
            const targetCutoff = asOfDate ? getIsoDateString(asOfDate) : null;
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
            if (diffDays === 1) return '1 day';
            return `${diffDays} days`;
        };

        // --- Table ---
        const tableRows = [];
        displayCustomers.forEach((c, idx) => {
            const due = computeDue(c);
            const roundedDue = Math.round(due) || 0;
            const isNegative = roundedDue < 0;
            tableRows.push([
                idx + 1,
                c.customerId || '-',
                c.companyName || c.customerName || '-',
                getLastTransDay(c),
                {
                    content: isNegative
                        ? `(-${Math.abs(roundedDue).toLocaleString('en-IN')})`
                        : `${roundedDue.toLocaleString('en-IN')}`,
                    styles: { fontStyle: isNegative ? 'bold' : 'normal', halign: 'right' }
                },
                '' // Remark field
            ]);
        });

        // Add Grand Total
        const totalDueVal = grandTotalDue !== undefined && grandTotalDue !== null
            ? grandTotalDue
            : customers.reduce((s, c) => s + (Math.round(computeDue(c)) || 0), 0);
        const roundedGt = Math.round(totalDueVal) || 0;
        const isGtNeg = roundedGt < 0;

        const gtContent = isGtNeg
            ? `(-${Math.abs(roundedGt).toLocaleString('en-IN')})`
            : `${roundedGt.toLocaleString('en-IN')}`;
        const gtColor = isGtNeg ? [5, 150, 105] : [220, 38, 38]; // emerald or rose
        tableRows.push([
            { content: 'GRAND TOTAL BALANCE', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: gtContent, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240], textColor: gtColor } },
            { content: '', styles: { fillColor: [240, 240, 240] } } // Remark empty total cell
        ]);

        autoTable(doc, {
            startY: yPos + 5,
            head: [['SL', 'ID', 'Company', 'Last Trans', 'Total Balance', 'Remark']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 8.5,
                cellPadding: { top: 0.65, bottom: 0.65, left: 1.5, right: 1.5 },
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                fontStyle: 'bold',
                halign: 'center',
                cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 }
            },
            columnStyles: {
                0: { cellWidth: 10, halign: 'center', overflow: 'hidden' }, // SL
                1: { cellWidth: 15, overflow: 'hidden' },                   // ID
                2: { cellWidth: 40, overflow: 'hidden' },                   // Company
                3: { cellWidth: 15, halign: 'center', overflow: 'hidden' }, // Last Trans. Day
                4: { cellWidth: 25, halign: 'right', overflow: 'hidden' },  // Total Balance
                5: { cellWidth: 80, overflow: 'hidden' }                    // Remark
            },
            margin: { left: margin, right: margin }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 12;
        if (finalY + 15 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 18;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineWidth(0.3);
        doc.setLineDashPattern([], 0);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);

        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        const dateSuffix = asOfDate ? `_${asOfDate}` : (dateStr ? `_${dateStr}` : '');
        openPdfDocument(doc, `Customer_Report${dateSuffix}`);
    } catch (error) {
        console.error("Customer Report PDF Generation Error:", error);
        alert(`Failed to generate Customer Report PDF: ${error.message}`);
    }
};

export const generatePaymentCollectionReportPDF = async (payments, filters, dateStr) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        // Use a format similar to other reports
        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Load company logo (same as Stock Report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (same as Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const isSingleCustomerType = filters?.customerType && filters.customerType !== 'All Customer';
        const reportTitle = isSingleCustomerType
            ? `${filters.customerType.toUpperCase()} COLLECTION REPORT`
            : "PAYMENT COLLECTION REPORT";
        const titleBadgeWidth = isSingleCustomerType ? 105 : 90;
        doc.roundedRect((pageWidth / 2) - (titleBadgeWidth / 2), y, titleBadgeWidth, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(reportTitle, pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill
        const dateRange = `${formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate)} — ${formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.customer) filterParts.push(`Customer: ${filters.customer}`);
        if (filters?.method) filterParts.push(`Method: ${filters.method}`);
        if (filters?.bankName) filterParts.push(`Bank: ${filters.bankName}`);
        if (isSingleCustomerType) filterParts.push(`Type: ${filters.customerType}`);
        const filterText = filterParts.join('   |   ');

        // Center: Date / Filter Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2 - 80);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Left Side: Total Records Pill
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        const recText = `Total Records: ${payments.length || 0}`;
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        const recTW = doc.getTextWidth(recText);
        doc.roundedRect(margin, y, recTW + 8, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(recText, margin + 4, y + 4.2);

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        let yPos = y + 8;

        // --- Table ---
        const tableRows = [];
        let grandTotal = 0;
        let totalDiscount = 0;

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

        const buildSectionRows = (sectionPayments, startSl = 1) => {
            const sectionRows = [];
            let sectionTotal = 0;
            let sectionDiscount = 0;

            const sortedSection = [...sectionPayments].sort((a, b) => {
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

            // Group payments by (date + customer) so that customer name is NOT merged across different dates
            const grouped = [];
            const groupMap = new Map();

            sortedSection.forEach((p, idx) => {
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

            let slCount = startSl;
            grouped.forEach((group) => {
                const rowSpan = group.payments.length;
                const sl = slCount++;
                const dateFormatted = formatDate(group.date);

                group.payments.forEach((p, pIdx) => {
                    const rawAmount = parseFloat(p.amount) || 0;
                    const discount = parseFloat(p.discount) || 0;
                    const amount = rawAmount;
                    sectionTotal += amount;
                    sectionDiscount += discount;

                    let remark = (p.reference || p.remarks || '').trim();
                    if (discount > 0) {
                        const discountText = `Discount (${discount.toLocaleString('en-IN')})`;
                        remark = remark ? `${remark}, ${discountText}` : discountText;
                    }

                    const isFirstRow = pIdx === 0;
                    const row = [];

                    if (isFirstRow) {
                        row.push({
                            content: sl.toString(),
                            rowSpan: rowSpan,
                            styles: { halign: 'center', valign: 'middle' }
                        });
                        row.push({
                            content: dateFormatted,
                            rowSpan: rowSpan,
                            styles: { valign: 'middle' }
                        });
                        row.push({
                            content: group.partyName,
                            rowSpan: rowSpan,
                            styles: { valign: 'middle', fontStyle: 'bold' }
                        });
                    }

                    row.push(p.place || p.customerAddress || '-');
                    row.push(p.method || '-');
                    row.push(p.method === 'Cash' ? (p.receiveBy || '-') : (p.bankName || '-'));
                    row.push((p.branch || '').trim() || '-');
                    row.push(p.accountNo || '-');
                    row.push(`${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                    row.push(remark || '-');

                    sectionRows.push(row);
                });
            });

            return {
                rows: sectionRows,
                total: sectionTotal,
                discount: sectionDiscount,
                nextSl: slCount
            };
        };

        const tableColumnStyles = {
            0: { cellWidth: 8, halign: 'center' },   // SL        8
            1: { cellWidth: 20 },                      // Date      20
            2: { cellWidth: 48, overflow: 'hidden' },  // Party     48
            3: { cellWidth: 28, overflow: 'hidden' },  // Location  28
            4: { cellWidth: 25 },                      // Method    20
            5: { cellWidth: 35, overflow: 'hidden' },  // Bank/Rec  38
            6: { cellWidth: 20, halign: 'left', overflow: 'hidden' }, // Branch 20
            7: { cellWidth: 28 },                      // Acct No   28
            8: { cellWidth: 27, halign: 'right' },     // Amount    27
            9: { cellWidth: 40, overflow: 'linebreak' } // Remark    40
        };

        const tableStyles = {
            fontSize: 9,
            cellPadding: 1.4,
            lineColor: [0, 0, 0],
            lineWidth: 0.1,
            textColor: [0, 0, 0],
            valign: 'middle'
        };

        const headStyles = {
            fillColor: [245, 245, 245],
            fontStyle: 'bold',
            halign: 'center',
            fontSize: 9
        };

        let currentY = yPos + 2;

        if (isSingleCustomerType) {
            const singleData = buildSectionRows(payments, 1);
            grandTotal = singleData.total;
            totalDiscount = singleData.discount;

            const footerRow = [
                { content: `TOTAL (${filters.customerType.toUpperCase()})`, colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: totalDiscount > 0 ? `Total Disc: ${totalDiscount.toLocaleString('en-IN')}` : '', styles: { fillColor: [240, 240, 240] } }
            ];

            autoTable(doc, {
                startY: currentY,
                head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Receiver', 'Branch', 'Account No', 'Amount', 'Remark']],
                body: singleData.rows,
                foot: [footerRow],
                showFoot: 'lastPage',
                theme: 'grid',
                styles: tableStyles,
                headStyles: headStyles,
                footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                columnStyles: tableColumnStyles,
                margin: { left: margin, right: margin }
            });
        } else {
            const generalList = payments.filter(p => !p.customerType || p.customerType === 'General Customer');
            const partyList = payments.filter(p => p.customerType === 'Party Customer');

            // --- Table 1: General Customer Collections ---
            if (generalList.length > 0) {
                const genData = buildSectionRows(generalList, 1);
                grandTotal += genData.total;
                totalDiscount += genData.discount;

                // Centered Section Tag for General Customer Table
                const genTagText = `GENERAL CUSTOMER COLLECTIONS (${generalList.length} ${generalList.length === 1 ? 'Record' : 'Records'})`;
                doc.setFontSize(8.5);
                doc.setFont('helvetica', 'bold');
                const genTagW = doc.getTextWidth(genTagText) + 14;
                const genTagX = (pageWidth / 2) - (genTagW / 2);

                doc.setFillColor(241, 245, 249);
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.3);
                doc.roundedRect(genTagX, currentY, genTagW, 5.8, 1.5, 1.5, 'FD');

                doc.setTextColor(30, 41, 59);
                doc.text(genTagText, pageWidth / 2, currentY + 4.1, { align: 'center' });

                const genFoot = [
                    { content: 'SUBTOTAL (GENERAL CUSTOMER)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: `${genData.total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: genData.discount > 0 ? `Disc: ${genData.discount.toLocaleString('en-IN')}` : '', styles: { fillColor: [240, 240, 240] } }
                ];

                autoTable(doc, {
                    startY: currentY + 7.5,
                    head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Receiver', 'Branch', 'Account No', 'Amount', 'Remark']],
                    body: genData.rows,
                    foot: [genFoot],
                    showFoot: 'lastPage',
                    theme: 'grid',
                    styles: tableStyles,
                    headStyles: headStyles,
                    footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                    columnStyles: tableColumnStyles,
                    margin: { left: margin, right: margin }
                });

                currentY = doc.lastAutoTable.finalY + 4;
            }

            // --- Table 2: Party Customer Collections (NEW Table) ---
            if (partyList.length > 0) {
                if (currentY + 30 > pageHeight - margin) {
                    doc.addPage();
                    currentY = margin + 12;
                }

                const partyStartSl = generalList.length + 1;
                const partyData = buildSectionRows(partyList, partyStartSl);
                grandTotal += partyData.total;
                totalDiscount += partyData.discount;

                // Centered Section Tag for Party Customer Table
                const partyTagText = `PARTY CUSTOMER COLLECTIONS (${partyList.length} ${partyList.length === 1 ? 'Record' : 'Records'})`;
                doc.setFontSize(8.5);
                doc.setFont('helvetica', 'bold');
                const partyTagW = doc.getTextWidth(partyTagText) + 14;
                const partyTagX = (pageWidth / 2) - (partyTagW / 2);

                doc.setFillColor(241, 245, 249);
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.3);
                doc.roundedRect(partyTagX, currentY, partyTagW, 5.8, 1.5, 1.5, 'FD');

                doc.setTextColor(30, 41, 59);
                doc.text(partyTagText, pageWidth / 2, currentY + 4.1, { align: 'center' });

                const partyFoot = [
                    { content: 'SUBTOTAL (PARTY CUSTOMER)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: `${partyData.total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: partyData.discount > 0 ? `Disc: ${partyData.discount.toLocaleString('en-IN')}` : '', styles: { fillColor: [240, 240, 240] } }
                ];

                autoTable(doc, {
                    startY: currentY + 7.5,
                    head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Receiver', 'Branch', 'Account No', 'Amount', 'Remark']],
                    body: partyData.rows,
                    foot: [partyFoot],
                    showFoot: 'lastPage',
                    theme: 'grid',
                    styles: tableStyles,
                    headStyles: headStyles,
                    footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                    columnStyles: tableColumnStyles,
                    margin: { left: margin, right: margin }
                });

                currentY = doc.lastAutoTable.finalY + 3;
            }

            // --- Grand Total Summary Table ---
            if (currentY + 16 > pageHeight - margin) {
                doc.addPage();
                currentY = margin + 12;
            }

            autoTable(doc, {
                startY: currentY,
                body: [[
                    { content: 'GRAND TOTAL (ALL CUSTOMERS)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230], fontSize: 9.5 } },
                    { content: `${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230], fontSize: 9.5 } },
                    { content: totalDiscount > 0 ? `Total Disc: ${totalDiscount.toLocaleString('en-IN')}` : '', styles: { fillColor: [230, 230, 230], fontStyle: 'bold' } }
                ]],
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.8,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0]
                },
                columnStyles: tableColumnStyles,
                margin: { left: margin, right: margin }
            });
        }

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 12;
        if (finalY + 8 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 16;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineWidth(0.3);
        doc.setLineDashPattern([], 0);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);

        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `Payment_Collection_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (error) {
        console.error("Payment Collection Report PDF Generation Error:", error);
        alert(`Failed to generate Payment Collection Report PDF: ${error.message}`);
    }
};

export const generateInsurancePaymentReportPDF = (payments, filters, dateStr, lcs = []) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Header
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title Box
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 45, 29, 90, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("INSURANCE PAYMENT REPORT", pageWidth / 2, 34, { align: 'center' });

        // Info Row
        let yPos = 44;
        doc.setFontSize(10);

        const colonX = margin + 33;
        const valueX = margin + 36;

        const dateRangeStr = (filters?.startDate || filters?.endDate)
            ? `${filters.startDate ? formatDate(filters.startDate) : 'Start'} to ${filters.endDate ? formatDate(filters.endDate) : 'Present'}`
            : 'All Time';

        doc.setFont('helvetica', 'bold');
        doc.text("Date Range", margin, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateRangeStr, valueX, yPos);

        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, yPos, { align: 'right' });

        if (filters?.companyName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Company Name", margin, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.companyName, valueX, yPos);
        }

        yPos += 5;
        doc.setFont('helvetica', 'bold');
        doc.text("Total Records", margin, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text((payments.length || 0).toString(), valueX, yPos);

        // Table Data
        const tableRows = [];
        let totalPaid = 0;
        let totalAdjusted = 0;

        const sortedPayments = [...payments].sort((a, b) => new Date(b.date) - new Date(a.date));
        sortedPayments.forEach((p, idx) => {
            const lc = (lcs || []).find(l => l.lcNo === p.lcNo);
            const paidVal = p.type === 'Return Collection' ? 0 : (parseFloat(p.amount) || 0);
            const adjVal = parseFloat(p.adjustedAmount) || 0;

            totalPaid += paidVal;
            totalAdjusted += adjVal;

            const { grossPrem, expReturn } = getLcMilestoneFinances(lc, p.amendmentNo);

            const grossPremStr = lc && grossPrem > 0 ? grossPrem.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-';
            const returnAmtStr = (p.isAdjustReturn || p.type === 'Return Collection')
                ? (lc && expReturn > 0 ? expReturn.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-')
                : '0.00';

            const lcDisplay = p.lcNo
                ? (p.amendmentNo ? `${p.lcNo}\n(${p.amendmentNo})` : p.lcNo)
                : '-';

            let bankDetails = p.bankName || '';
            if (bankDetails) {
                if (p.branch) bankDetails += ` (${p.branch})`;
                if (p.accountNo) bankDetails += ` [A/C: ${p.accountNo}]`;
            }
            const refDisplay = bankDetails
                ? (p.reference ? `${bankDetails} - Ref: ${p.reference}` : bankDetails)
                : ((p.reference || '').trim() || '-');

            tableRows.push([
                idx + 1,
                formatDate(p.date),
                p.companyName || '-',
                lcDisplay,
                p.method || '-',
                refDisplay,
                grossPremStr,
                returnAmtStr,
                paidVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                adjVal > 0 ? adjVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                p.status || 'Adjusted'
            ]);
        });

        // Add Grand Total row
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalAdjusted.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: '', styles: { fillColor: [240, 240, 240] } }
        ]);

        autoTable(doc, {
            startY: yPos + 8,
            head: [['SL', 'Date', 'Insurance Company', 'LC No', 'Method', 'Reference', 'Gross Premium', 'Return Amount', 'Paid', 'Adjusted', 'Status']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 1.4,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 9,
                halign: 'center'
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },
                1: { cellWidth: 20, halign: 'center' },
                2: { cellWidth: 48, halign: 'left', overflow: 'hidden' },
                3: { cellWidth: 28, halign: 'left' },
                4: { cellWidth: 18, halign: 'center' },
                5: { cellWidth: 26, halign: 'left' },
                6: { cellWidth: 30, halign: 'right' },
                7: { cellWidth: 30, halign: 'right' },
                8: { cellWidth: 26, halign: 'right' },
                9: { cellWidth: 26, halign: 'right' },
                10: { cellWidth: 17, halign: 'center' }
            },
            margin: { left: margin, right: margin }
        });

        // Signatures
        let finalY = doc.lastAutoTable.finalY + 15;
        if (finalY + 15 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 15;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineWidth(0.3);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `Insurance_Payment_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (error) {
        console.error("Insurance Payment Report PDF Generation Error:", error);
        alert(`Failed to generate Insurance Payment Report PDF: ${error.message}`);
    }
};

export const generateCustomerHistoryPDF = async (customer, historyData, summary, filters, activeTab) => {
    try {
        const isPurchase = activeTab === 'purchase';
        const isSales = activeTab === 'sales';
        const isAll = activeTab === 'all';
        const isPayment = activeTab === 'payment';

        // Purchase, Sales, Payment history reports use Portrait ('p'); All history uses Landscape ('l')
        const isPortrait = isPurchase || isSales || isPayment;
        const doc = new jsPDF({ orientation: isPortrait ? 'p' : 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        const customerType = (customer.customerType || '').toLowerCase();
        const isParty = customerType.includes('party');

        // Ensure history data is sorted ascending by date for reports
        const sortedHistoryData = [...historyData].sort((a, b) => new Date(a.date) - new Date(b.date));

        let reportTitle = "";
        if (isPurchase) reportTitle = "CUSTOMER PURCHASE HISTORY";
        else if (isSales) reportTitle = "CUSTOMER SALES HISTORY";
        else if (isPayment) reportTitle = "CUSTOMER PAYMENT HISTORY";
        else if (isAll) reportTitle = "CUSTOMER ALL TRANSACTION HISTORY";

        let infoStartY = 47;

        if (isParty) {
            // --- Header (Matching Stock Report PDF style) ---
            const logoImg = await new Promise((resolve) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    resolve(canvas.toDataURL('image/png'));
                };
                img.onerror = () => resolve(null);
                img.src = '/logo.png';
            });

            if (logoImg) {
                doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
            } else {
                doc.setFillColor(249, 115, 22);
                doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
                doc.setTextColor(255, 255, 255);
                doc.setFontSize(16);
                doc.setFont('helvetica', 'bold');
                doc.text("A", margin + 9, margin + 11, { align: 'center' });
            }

            await preloadFrauncesFont().catch(() => { });
            const isFrauncesLoaded = ensureFrauncesFont(doc);

            const xPos = margin + 22;
            const headerYPos = margin + 11;

            doc.setFontSize(26);
            if (isFrauncesLoaded) {
                doc.setFont('Fraunces', 'normal');
            } else {
                doc.setFont('helvetica', 'bold');
            }

            doc.setTextColor(210, 210, 210);
            if (typeof doc.setTextRenderingMode === 'function') {
                doc.setTextRenderingMode(0);
            }
            doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

            doc.setTextColor(249, 115, 22);
            if (typeof doc.setTextRenderingMode === 'function') {
                doc.setTextRenderingMode(0);
            }
            doc.text("ANI ENTERPRISE", xPos, headerYPos);

            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0, 0, 0);
            doc.text([
                "766, H.M Tower, Level-06",
                "Borogola, Bogura, Bangladesh",
                "Tel: +8802588813057",
                "Email: anienterprise051@gmail.com"
            ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

            // Orange divider line
            let y = margin + 20;
            doc.setDrawColor(249, 115, 22);
            doc.setLineWidth(0.6);
            doc.line(margin, y, pageWidth - margin, y);

            // Orange Title badge
            y += 2;
            const badgeW = isAll ? 96 : 86;
            doc.setFillColor(249, 115, 22);
            doc.roundedRect((pageWidth / 2) - (badgeW / 2), y, badgeW, 7, 2, 2, 'F');
            doc.setFontSize(11);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(255, 255, 255);
            doc.text(reportTitle, pageWidth / 2, y + 5, { align: 'center' });

            doc.setTextColor(0, 0, 0);
            doc.setDrawColor(0, 0, 0);
            infoStartY = y + 14;
        } else {
            // --- Header (Original for General Customer) ---
            doc.setFontSize(22);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0);
            doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

            doc.setFontSize(10);
            doc.setFont('helvetica', 'normal');
            doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
            doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

            // Separator
            doc.setDrawColor(0);
            doc.setLineWidth(0.5);
            doc.line(margin, 32, pageWidth - margin, 32);

            // Report Title
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(0);
            doc.rect(pageWidth / 2 - 50, 29, 100, 8, 'FD');
            doc.setFontSize(12);
            doc.setFont('helvetica', 'bold');
            doc.text(reportTitle, pageWidth / 2, 34, { align: 'center' });
        }

        // --- Info Row ---
        let yPos = infoStartY;
        const infoValOffset = isParty ? 21 : 25;
        doc.setFontSize(isParty ? 9 : 10);
        doc.setFont('helvetica', 'bold');
        doc.text("Company:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        const companyText = customer.companyName || '-';
        if (isParty) {
            const companyLines = doc.splitTextToSize(companyText, 42);
            doc.text(companyLines, margin + infoValOffset, yPos);
            if (companyLines.length > 1) yPos += (companyLines.length - 1) * 4;
        } else {
            doc.text(companyText, margin + infoValOffset, yPos);
        }

        if (customer.customerName && customer.customerName !== customer.companyName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Customer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            if (isParty) {
                const custLines = doc.splitTextToSize(customer.customerName, 42);
                doc.text(custLines, margin + infoValOffset, yPos);
                if (custLines.length > 1) yPos += (custLines.length - 1) * 4;
            } else {
                doc.text(customer.customerName, margin + infoValOffset, yPos);
            }
        }

        yPos += 5;
        doc.setFont('helvetica', 'bold');
        doc.text("Contact:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(customer.phone || '-', margin + infoValOffset, yPos);

        if (filters.startDate || filters.endDate) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
            const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
            doc.text(`${start} to ${end}`, margin + infoValOffset, yPos);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, infoStartY, { align: 'right' });

        // --- Table ---
        const tableRows = [];

        if (isAll) {
            reportTitle = "CUSTOMER ACCOUNT LEDGER";
            if (summary.isFiltered) {
                const openingBalanceRow = [
                    "—",
                    {
                        content: "Opening Balance",
                        colSpan: isParty ? 10 : 8,
                        styles: { halign: 'center', fontStyle: 'bold' }
                    },
                    `${(Math.round(summary.openingBalance || 0) || 0).toLocaleString('en-IN')}`
                ];
                tableRows.push(openingBalanceRow);
            }

            let grandQty = 0;
            let grandDebit = 0;
            let grandCredit = 0;
            let grandDiscount = 0;
            let grandTruck = 0;

            // Merge same invoice if date is same for sales, purchases, and returns
            const mergedChronoHistory = sortedHistoryData.reduce((acc, item) => {
                const formattedDate = formatDate(item.date);
                const refNo = (item.invoiceNo || item.lcNo || item.purchaseNo || item.receiptNo || '').trim().toUpperCase();
                const canMerge = Boolean(refNo && refNo !== '-' && refNo !== '—' && (item.type === 'sale' || item.type === 'purchase' || item.type === 'return'));

                const existing = canMerge
                    ? acc.find(x => x.type === item.type && formatDate(x.date) === formattedDate && (x.refNo || '').toUpperCase() === refNo)
                    : null;

                if (existing) {
                    existing.subItems.push(item);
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
                    subItems: [item],
                    totalAmount: parseFloat(item.amount || 0),
                    totalPaid: parseFloat(item.paid || item.truckFare || 0),
                    totalDiscount: parseFloat(item.discount || 0),
                    totalQty: parseFloat(item.quantity || item.qty || 0),
                    totalReturnExpense: parseFloat(item.returnExpense || 0),
                    runningBalance: item.runningBalance
                });
                return acc;
            }, []);

            let lastBalance = sortedHistoryData.length > 0 ? sortedHistoryData[sortedHistoryData.length - 1].runningBalance : 0;

            mergedChronoHistory.forEach((entry, idx) => {
                const typeLabel = entry.type === 'sale' ? '[SALE]' : (entry.type === 'payment' ? '[COLLECTION]' : (entry.type === 'payToCustomer' ? '[PAYOUT]' : (entry.type === 'return' ? '[RETURN]' : '[PURCHASE]')));
                let particularsStr = "";

                if (entry.subItems.length > 1) {
                    const lines = [];
                    entry.subItems.forEach(si => {
                        const siTypeLabel = si.type === 'sale' ? '[SALE]' : (si.type === 'purchase' ? '[PURCHASE]' : '[RETURN]');
                        const siBrand = si.brand && si.brand !== '-' ? ` (${si.brand})` : '';
                        const siProd = si.product ? `${si.product}${siBrand}` : 'Item';

                        let line = `${siTypeLabel} ${siProd}`;
                        if (si.reason) {
                            line += ` (Reason: ${si.reason})`;
                        }
                        lines.push(line);
                    });

                    if (entry.totalPaid > 0 && (entry.type === 'sale' || entry.type === 'purchase')) {
                        lines.push(`Truck Fare paid (Tk. ${entry.totalPaid.toLocaleString('en-IN')})`);
                    }

                    const notes = [...new Set(entry.subItems.map(si => si.remarks || si.note || si.reference || si.narration).filter(Boolean))];
                    if (notes.length > 0) {
                        lines.push(`Note: ${notes.join(', ')}`);
                    }

                    if (entry.type === 'return' && entry.totalReturnExpense > 0) {
                        lines.push(`Return Expense: Tk. ${entry.totalReturnExpense.toLocaleString('en-IN')}`);
                    }

                    particularsStr = lines.join('\n');
                } else {
                    const item = entry.subItems[0];
                    if (item.type === 'sale' || item.type === 'purchase' || item.type === 'return') {
                        const pBrand = item.brand && item.brand !== '-' ? ` (${item.brand})` : '';
                        const pName = item.product ? `${item.product}${pBrand}` : (item.type === 'sale' ? 'Sales Invoice' : (item.type === 'return' ? 'Product Return' : 'Purchase Invoice'));
                        particularsStr = `${typeLabel} ${pName}`;
                        if (item.reason) {
                            particularsStr += `\nReason: ${item.reason}`;
                        }
                    } else if (item.type === 'payment') {
                        const mStr = `${item.method}${item.bankName || item.receiveBy ? ` (${item.bankName || item.receiveBy})` : ''}`;
                        particularsStr = `${typeLabel} ${mStr}`;
                    } else if (item.type === 'payToCustomer') {
                        const mStr = `${item.method}${item.bankName || item.paidBy ? ` (${item.bankName || item.paidBy})` : ''}`;
                        particularsStr = `${typeLabel} ${mStr}`;
                    }

                    const tfVal = parseFloat(item.paid || item.truckFare || 0);
                    if ((item.type === 'sale' || item.type === 'purchase') && tfVal > 0) {
                        particularsStr += `\nTruck Fare paid (Tk. ${tfVal.toLocaleString('en-IN')})`;
                    }

                    const noteVal = item.remarks || item.note || item.reference || item.narration;
                    if (noteVal) {
                        particularsStr += `\nNote: ${noteVal}`;
                    }

                    if (item.type === 'return' && parseFloat(item.returnExpense || 0) > 0) {
                        particularsStr += `\nReturn Expense: Tk. ${parseFloat(item.returnExpense).toLocaleString('en-IN')}`;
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

                let qtyColStr = '-';
                let rateColStr = '-';
                if (entry.type === 'sale' || entry.type === 'purchase' || entry.type === 'return') {
                    if (entry.subItems.length > 1) {
                        qtyColStr = entry.subItems.map(si => {
                            const q = parseFloat(si.quantity || si.qty || 0);
                            return q > 0 ? q.toLocaleString('en-US') : '-';
                        }).join('\n');

                        rateColStr = entry.subItems.map(si => {
                            const r = parseFloat(si.rate || 0);
                            return r > 0 ? r.toLocaleString('en-IN') : '-';
                        }).join('\n');
                    } else {
                        const item = entry.subItems[0];
                        const q = parseFloat(item.quantity || item.qty || 0);
                        const r = parseFloat(item.rate || 0);
                        qtyColStr = q > 0 ? q.toLocaleString('en-US') : '-';
                        rateColStr = r > 0 ? r.toLocaleString('en-IN') : '-';
                    }
                }

                grandQty += qtyVal;
                grandDebit += debitVal;
                grandCredit += creditVal;
                grandDiscount += discVal;

                let portColStr = '-';
                let truckColStr = '-';
                let entryTruck = 0;
                if (isParty) {
                    if (entry.type === 'sale' || entry.type === 'purchase') {
                        if (entry.subItems.length > 1) {
                            portColStr = entry.subItems.map(si => si.port || entry.port || '-').join('\n');
                            truckColStr = entry.subItems.map(si => {
                                const t = si.truck !== undefined && si.truck !== null && si.truck !== '' ? si.truck : (si.truckNo || '');
                                if (!t || t === 0 || t === '0') return '-';
                                const n = Number(t);
                                return !isNaN(n) && n > 0 ? String(n) : String(t);
                            }).join('\n');
                            entry.subItems.forEach(si => {
                                const rawT = si.truck !== undefined && si.truck !== null && si.truck !== '' ? si.truck : (si.truckNo || '');
                                const n = parseFloat(rawT);
                                if (!isNaN(n) && n > 0) entryTruck += n;
                            });
                        } else {
                            const item = entry.subItems[0];
                            portColStr = item.port || entry.port || '-';
                            const rawT = item.truck !== undefined && item.truck !== null && item.truck !== '' && item.truck !== 0 ? item.truck : (item.truckNo || '');
                            if (!rawT || rawT === '0') {
                                truckColStr = '-';
                            } else {
                                const n = Number(rawT);
                                truckColStr = !isNaN(n) && n > 0 ? String(n) : String(rawT);
                            }
                            const n = parseFloat(rawT);
                            if (!isNaN(n) && n > 0) entryTruck += n;
                        }
                    }
                    grandTruck += entryTruck;
                }

                const balNum = parseFloat(entry.runningBalance || 0);
                const balFormatted = (Math.round(balNum) || 0).toLocaleString('en-IN');

                const row = [
                    idx + 1,
                    formatDate(entry.date),
                    entry.refNo || '-',
                    particularsStr,
                    ...(isParty ? [portColStr, truckColStr] : []),
                    qtyColStr,
                    rateColStr,
                    debitVal > 0 ? debitVal.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-',
                    creditVal > 0 ? creditVal.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-',
                    discVal > 0 ? discVal.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-',
                    balFormatted
                ];
                tableRows.push(row);
            });

            const head = isParty
                ? ['SL', 'Date', 'Ref No', 'Particulars', 'Port', 'Truck', 'Qty', 'Rate', 'Debit (Dr)', 'Credit (Cr)', 'Discount', 'Balance']
                : ['SL', 'Date', 'Ref No', 'Particulars', 'Qty', 'Rate', 'Debit (Dr)', 'Credit (Cr)', 'Discount', 'Balance'];

            const lastBalFormatted = (Math.round(lastBalance) || 0).toLocaleString('en-IN');

            const foot = isParty ? [
                { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandTruck > 0 ? grandTruck.toLocaleString('en-US') : '-', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandQty > 0 ? grandQty.toLocaleString('en-US') : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } },
                { content: grandDebit > 0 ? grandDebit.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandCredit > 0 ? grandCredit.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandDiscount > 0 ? grandDiscount.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: lastBalFormatted, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
            ] : [
                { content: 'GRAND TOTAL', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandQty > 0 ? grandQty.toLocaleString('en-US') : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } },
                { content: grandDebit > 0 ? grandDebit.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandCredit > 0 ? grandCredit.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: grandDiscount > 0 ? grandDiscount.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: lastBalFormatted, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
            ];

            // Draw Single Summary Card (matching C&F History style)
            const cardY = isParty ? 38 : 43;
            const cardWidth = 78;
            const cardHeight = isParty ? 28 : 23;
            const cardX = (pageWidth - cardWidth) / 2;

            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(0);
            doc.setLineWidth(0.2);
            doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

            doc.setFontSize(9);
            doc.setTextColor(0);
            doc.setFont('helvetica', 'bold');

            const cardLineHeight = 5;
            let currentCardY = cardY + 1;

            if (isParty) {
                currentCardY += cardLineHeight;
                doc.text("TOTAL TRUCK", cardX + 4, currentCardY);
                doc.text(":", cardX + 40, currentCardY);
                doc.text(grandTruck.toLocaleString('en-US'), cardX + 44, currentCardY);
            }

            currentCardY += cardLineHeight;
            doc.text("TOTAL DEBIT (DR)", cardX + 4, currentCardY);
            doc.text(":", cardX + 40, currentCardY);
            doc.text(grandDebit.toLocaleString('en-IN', { maximumFractionDigits: 0 }), cardX + 44, currentCardY);

            currentCardY += cardLineHeight;
            doc.text("TOTAL CREDIT (CR)", cardX + 4, currentCardY);
            doc.text(":", cardX + 40, currentCardY);
            doc.text(grandCredit.toLocaleString('en-IN', { maximumFractionDigits: 0 }), cardX + 44, currentCardY);

            currentCardY += cardLineHeight;
            doc.text("TOTAL DISCOUNT", cardX + 4, currentCardY);
            doc.text(":", cardX + 40, currentCardY);
            doc.text(grandDiscount.toLocaleString('en-IN', { maximumFractionDigits: 0 }), cardX + 44, currentCardY);

            currentCardY += cardLineHeight;
            doc.text("TOTAL BALANCE", cardX + 4, currentCardY);
            doc.text(":", cardX + 40, currentCardY);
            doc.text(lastBalFormatted, cardX + 44, currentCardY);

            const tableStartY = Math.max(yPos + 8, cardY + cardHeight + 4);

            autoTable(doc, {
                startY: tableStartY,
                head: [head],
                body: tableRows,
                foot: [foot],
                theme: 'grid',
                showFoot: 'lastPage',
                rowPageBreak: 'avoid',
                styles: { fontSize: 9, cellPadding: { top: 1, bottom: 1, left: 1.5, right: 1.5 }, minCellHeight: 5, lineColor: [0, 0, 0], lineWidth: 0.1, textColor: [0, 0, 0], valign: 'top' },
                headStyles: { fillColor: [245, 245, 245], fontStyle: 'bold', halign: 'center', noWrap: true, valign: 'middle' },
                columnStyles: isParty ? {
                    0: { halign: 'center', cellWidth: 8 },
                    1: { cellWidth: 20, halign: 'center' },
                    2: { cellWidth: 24, halign: 'center' },
                    3: { cellWidth: 64, halign: 'left', fontStyle: 'normal' },
                    4: { cellWidth: 22, halign: 'center' },
                    5: { cellWidth: 14, halign: 'center' },
                    6: { halign: 'right', cellWidth: 22 },
                    7: { halign: 'right', cellWidth: 20 },
                    8: { halign: 'right', cellWidth: 24, fontStyle: 'bold' },
                    9: { halign: 'right', cellWidth: 23, fontStyle: 'bold' },
                    10: { halign: 'right', cellWidth: 18 },
                    11: { halign: 'right', cellWidth: 28, fontStyle: 'bold' }
                } : {
                    0: { halign: 'center', cellWidth: 10 },
                    1: { cellWidth: 24, halign: 'center' },
                    2: { cellWidth: 26, halign: 'center' },
                    3: { cellWidth: 85, halign: 'left', fontStyle: 'normal' },
                    4: { halign: 'right', cellWidth: 22 },
                    5: { halign: 'right', cellWidth: 20 },
                    6: { halign: 'right', cellWidth: 25, fontStyle: 'bold' },
                    7: { halign: 'right', cellWidth: 25, fontStyle: 'bold' },
                    8: { halign: 'right', cellWidth: 22 },
                    9: { halign: 'right', cellWidth: 28, fontStyle: 'bold' }
                },
                willDrawCell: (data) => {
                    if (data.section === 'body' && data.column.index === 3 && data.cell.text && data.cell.text.length > 0) {
                        data.cell.savedLines = [...data.cell.text];
                        data.cell.text = [];
                    }
                },
                didDrawCell: (data) => {
                    if (data.section === 'body' && data.column.index === 3 && data.cell.savedLines && data.cell.savedLines.length > 0) {
                        const cell = data.cell;
                        const lines = cell.savedLines;
                        const fontSize = cell.styles.fontSize || 9;
                        const lineHeight = (fontSize * 1.15) / 2.8346;
                        let startY = cell.y + cell.padding('top') + (fontSize * 0.8 / 2.8346);
                        const startX = cell.x + cell.padding('left');

                        lines.forEach((line) => {
                            const tagMatch = line.match(/^(\[(?:SALE|PURCHASE|COLLECTION|PAYOUT|RETURN)\])(.*)/i);
                            if (tagMatch) {
                                const tag = tagMatch[1];
                                const rest = tagMatch[2];

                                doc.setFont('helvetica', 'bold');
                                doc.setFontSize(fontSize);
                                doc.setTextColor(0, 0, 0);
                                doc.text(tag, startX, startY);

                                const tagWidth = doc.getTextWidth(tag);

                                doc.setFont('helvetica', 'normal');
                                doc.setFontSize(fontSize);
                                doc.setTextColor(0, 0, 0);
                                doc.text(rest, startX + tagWidth, startY);
                            } else {
                                doc.setFont('helvetica', 'normal');
                                doc.setFontSize(fontSize);
                                doc.setTextColor(0, 0, 0);
                                doc.text(line, startX, startY);
                            }
                            startY += lineHeight;
                        });
                    }
                },
                margin: { left: margin, right: margin }
            });
        } else if (isSales) {
            let totalQty = 0, totalAmt = 0, totalDisc = 0, totalTrucksCount = 0;
            let slIndex = 1;
            const selectedPaymentRows = isParty && Array.isArray(summary?.selectedSalesPaymentRows)
                ? summary.selectedSalesPaymentRows
                : [];

            const invoiceGroups = [];
            sortedHistoryData.forEach(item => {
                const dateStr = formatDate(item.date);
                const invNo = item.invoiceNo || '-';
                const lcNo = item.lcNo || '-';
                const key = isParty ? `${dateStr}_${invNo}_${lcNo}` : `${dateStr}_${invNo}`;

                let ig = invoiceGroups.find(g => g.key === key);
                if (!ig) {
                    ig = { key, dateStr, invNo, lcNo, products: [] };
                    invoiceGroups.push(ig);
                }
                const prodKey = item.product || '-';
                let pg = ig.products.find(p => p.prodKey === prodKey);
                if (!pg) {
                    pg = { prodKey, items: [] };
                    ig.products.push(pg);
                }
                pg.items.push(item);
            });

            invoiceGroups.forEach((ig, igIndex) => {
                const totalRowsForInv = ig.products.reduce((sum, p) => sum + p.items.length, 0);
                let isFirstRowOfInv = true;
                const selectedPayment = isParty ? selectedPaymentRows[igIndex] : null;

                ig.products.forEach((pg) => {
                    const totalRowsForProd = pg.items.length;
                    let isFirstRowOfProd = true;

                    pg.items.forEach((item) => {
                        const qty = parseFloat(item.quantity || 0);
                        const amt = parseFloat(item.amount || 0);
                        const disc = parseFloat(item.discount || 0);
                        const trucksCount = parseFloat(item.truck || 0);
                        totalQty += qty;
                        totalAmt += amt;
                        totalDisc += disc;
                        if (!isNaN(trucksCount)) totalTrucksCount += trucksCount;

                        const row = [];

                        // Merged SL, Date and Invoice (and LC for party)
                        if (isFirstRowOfInv) {
                            row.push({ content: slIndex++, rowSpan: totalRowsForInv, styles: { halign: 'center', valign: 'middle' } });
                            row.push({ content: ig.dateStr, rowSpan: totalRowsForInv, styles: { halign: 'center', valign: 'middle' } });
                            row.push({ content: ig.invNo, rowSpan: totalRowsForInv, styles: { valign: 'middle' } });
                            if (isParty) {
                                const lcText = ig.lcNo && ig.lcNo !== '-' ? String(ig.lcNo).trim().slice(-5) : '-';
                                row.push({ content: lcText, rowSpan: totalRowsForInv, styles: { valign: 'middle' } });
                            }
                        }

                        // Merged Product
                        if (isFirstRowOfProd) {
                            row.push({ content: pg.prodKey, rowSpan: totalRowsForProd, styles: { valign: 'middle' } });
                        }

                        if (isParty) {
                            row.push({ content: item.truck || '-', styles: { halign: 'center' } });
                        } else {
                            row.push(item.brand || '-');
                        }

                        row.push(
                            { content: qty.toLocaleString('en-US'), styles: { halign: 'right' } },
                            { content: `${parseFloat(item.rate || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, styles: { halign: 'right' } },
                            { content: `${amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, styles: { halign: 'right' } }
                        );

                        if (isParty) {
                            if (isFirstRowOfInv) {
                                row.push(
                                    {
                                        content: selectedPayment ? (selectedPayment.displayDate || '-') : '-',
                                        rowSpan: totalRowsForInv,
                                        styles: { halign: 'center', valign: 'middle' }
                                    },
                                    {
                                        content: selectedPayment
                                            ? `${(parseFloat(selectedPayment.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                                            : '-',
                                        rowSpan: totalRowsForInv,
                                        styles: { halign: 'right', valign: 'middle' }
                                    }
                                );
                            }
                        } else {
                            row.push({ content: `${disc.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, styles: { halign: 'right' } });
                        }

                        tableRows.push(row);

                        isFirstRowOfInv = false;
                        isFirstRowOfProd = false;
                    });
                });
            });

            if (isParty && selectedPaymentRows.length > invoiceGroups.length) {
                selectedPaymentRows.slice(invoiceGroups.length).forEach((paymentRow) => {
                    tableRows.push([
                        { content: '-', styles: { halign: 'center' } },
                        { content: '-', styles: { halign: 'center' } },
                        '-',
                        '-',
                        '-',
                        { content: '-', styles: { halign: 'center' } },
                        { content: '-', styles: { halign: 'right' } },
                        { content: '-', styles: { halign: 'right' } },
                        { content: '-', styles: { halign: 'right' } },
                        { content: paymentRow.displayDate || '-', styles: { halign: 'center' } },
                        { content: `${(parseFloat(paymentRow.amount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, styles: { halign: 'right' } }
                    ]);
                });
            }

            const totalSelectedPaymentAmt = isParty
                ? selectedPaymentRows.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0)
                : 0;
            const salesBalanceAmt = totalAmt - totalSelectedPaymentAmt;

            // Add Grand Total row
            if (isParty) {
                tableRows.push([
                    { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: totalTrucksCount.toLocaleString('en-US'), styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { fillColor: [240, 240, 240] } },
                    { content: totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { fillColor: [240, 240, 240] } },
                    {
                        content: selectedPaymentRows.length > 0
                            ? totalSelectedPaymentAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 })
                            : '-',
                        styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] }
                    }
                ]);
            } else {
                tableRows.push([
                    { content: 'GRAND TOTAL', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { fillColor: [240, 240, 240] } },
                    { content: totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: totalDisc.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
                ]);
            }

            let tableStartY = yPos + 10;
            if (isParty) {
                // Centered Summary Card for Border Customer Sales History
                const cardY = 38;
                const cardWidth = 68;
                const cardHeight = 23;
                const cardX = (pageWidth - cardWidth) / 2;

                doc.setFillColor(255, 255, 255);
                doc.setDrawColor(0);
                doc.setLineWidth(0.2);
                doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

                doc.setFontSize(9);
                doc.setTextColor(0);
                doc.setFont('helvetica', 'bold');

                const cardLineHeight = 5;
                let currentCardY = cardY + 1;

                currentCardY += cardLineHeight;
                doc.text("TOTAL TRUCK", cardX + 3, currentCardY);
                doc.text(":", cardX + 31, currentCardY);
                doc.text(totalTrucksCount.toLocaleString('en-US'), cardX + 34, currentCardY);

                currentCardY += cardLineHeight;
                doc.text("TOTAL AMOUNT", cardX + 3, currentCardY);
                doc.text(":", cardX + 31, currentCardY);
                doc.text(totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cardX + 34, currentCardY);

                currentCardY += cardLineHeight;
                doc.text("PAID AMOUNT", cardX + 3, currentCardY);
                doc.text(":", cardX + 31, currentCardY);
                doc.text(totalSelectedPaymentAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cardX + 34, currentCardY);

                currentCardY += cardLineHeight;
                doc.text("BALANCE", cardX + 3, currentCardY);
                doc.text(":", cardX + 31, currentCardY);
                doc.text(salesBalanceAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cardX + 34, currentCardY);

                tableStartY = Math.max(yPos + 8, cardY + cardHeight + 4);
            }

            const headers = isParty
                ? [['SL', 'Date', 'Invoice No', 'LC No', 'Product', 'Truck', 'Qty(kg)', 'Rate(TK)', 'Amount', 'Payment Date', 'Payment Amount']]
                : [['SL', 'Date', 'Invoice No', 'Product', 'Brand', 'Qty(KG)', 'Rate(TK)', 'Amount', 'Disc']];

            autoTable(doc, {
                startY: tableStartY,
                head: headers,
                body: tableRows,
                theme: 'grid',
                styles: { fontSize: isParty ? 8.5 : 9, cellPadding: isParty ? 1 : 1.2, lineColor: [0, 0, 0], lineWidth: 0.1, textColor: [0, 0, 0] },
                headStyles: { fillColor: [245, 245, 245], fontStyle: 'bold', halign: 'center', valign: 'middle' },
                columnStyles: isParty ? {
                    0: { halign: 'center', cellWidth: 8 },    // SL
                    1: { cellWidth: 19, halign: 'center' },   // Date
                    2: { cellWidth: 18 },                     // Invoice No
                    3: { cellWidth: 12 },                     // LC No (last 5 digits)
                    4: { cellWidth: 28 },                     // Product (single line)
                    5: { halign: 'center', cellWidth: 11 },   // Truck
                    6: { halign: 'right', cellWidth: 18 },    // Qty(kg)
                    7: { halign: 'right', cellWidth: 20 },    // Rate(TK)
                    8: { halign: 'right', cellWidth: 25 },    // Amount
                    9: { halign: 'center', cellWidth: 20 },   // Payment Date
                    10: { halign: 'right', cellWidth: 24 }    // Payment Amount -> Total: 200mm
                } : {
                    0: { halign: 'center', cellWidth: 10 },   // SL
                    1: { cellWidth: 22, halign: 'center' },   // Date
                    2: { cellWidth: 25 },                     // Invoice No
                    3: { cellWidth: 25 },                     // Product
                    4: { halign: 'left', cellWidth: 38 },     // Brand
                    5: { halign: 'right', cellWidth: 20 },    // Qty
                    6: { halign: 'right', cellWidth: 18 },    // Rate
                    7: { halign: 'right', cellWidth: 25 },    // Amount
                    8: { halign: 'right', cellWidth: 18 }     // Disc
                },
                margin: { left: margin, right: margin }
            });
        } else if (isPurchase) {
            let totalQty = 0;
            let totalAmount = 0;
            let totalDiscount = 0;
            let totalPaid = 0;
            let totalBalance = 0;

            sortedHistoryData.forEach((item, idx) => {
                const qty = parseFloat(item.quantity || item.qty || 0);
                const rate = parseFloat(item.rate || 0);
                const amount = parseFloat(item.amount || 0);
                const discount = parseFloat(item.discount || 0);
                const paid = parseFloat(item.paid || item.paidAmount || 0);
                const balance = item.balance !== undefined ? parseFloat(item.balance) : Math.max(0, amount - discount - paid);

                totalQty += qty;
                totalAmount += amount;
                totalDiscount += discount;
                totalPaid += paid;
                totalBalance += balance;

                tableRows.push([
                    idx + 1,
                    formatDate(item.date),
                    item.purchaseNo || item.invoiceNo || item.lcNo || '-',
                    item.product || item.productName || '-',
                    item.brand || '-',
                    qty > 0 ? qty.toLocaleString('en-US') : '-',
                    rate > 0 ? rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                    amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    discount > 0 ? discount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00',
                    paid > 0 ? paid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00',
                    balance > 0 ? Math.round(balance).toLocaleString('en-IN') : '0',
                    item.warehouse || '-'
                ]);
            });

            // Grand Total row
            tableRows.push([
                { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: totalQty > 0 ? totalQty.toLocaleString('en-US') : '0', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } },
                { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: totalDiscount > 0 ? totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: totalPaid > 0 ? totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: (Math.round(totalBalance) || 0).toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos + 10,
                head: [['SL', 'Date', 'Purchase No', 'Product', 'Brand', 'Qty', 'Rate', 'Amount', 'Disc.', 'Paid', 'Balance', 'WH']],
                body: tableRows,
                theme: 'grid',
                styles: { fontSize: 9, cellPadding: 1, lineColor: [0, 0, 0], lineWidth: 0.1, textColor: [0, 0, 0] },
                headStyles: { fillColor: [245, 245, 245], fontStyle: 'bold', halign: 'center', valign: 'middle', textColor: [0, 0, 0] },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 7 },   // SL
                    1: { halign: 'center', cellWidth: 19 },  // Date
                    2: { halign: 'center', cellWidth: 18 },  // Purchase No
                    3: { halign: 'left', cellWidth: 21 },    // Product
                    4: { halign: 'left', cellWidth: 16 },    // Brand
                    5: { halign: 'right', cellWidth: 14 },   // Qty
                    6: { halign: 'right', cellWidth: 12 },   // Rate
                    7: { halign: 'right', cellWidth: 24 },   // Amount
                    8: { halign: 'right', cellWidth: 15 },   // Disc.
                    9: { halign: 'right', cellWidth: 24 },   // Paid
                    10: { halign: 'right', cellWidth: 15 },  // Balance
                    11: { halign: 'center', cellWidth: 18 }  // WH -> Total: 200mm
                },
                margin: { left: margin, right: margin }
            });
        } else {
            let totalCollectedAmt = 0;
            sortedHistoryData.forEach((item, idx) => {
                const amt = parseFloat(item.amount || 0);
                const disc = parseFloat(item.discount || 0);
                totalCollectedAmt += amt;
                tableRows.push([
                    idx + 1,
                    formatDate(item.date),
                    item.method || '-',
                    `${item.method === 'Cash' ? (item.receiveBy || '-') : (item.bankName || item.mobileType || '-')}${disc > 0 ? `\n(Disc: ${disc.toLocaleString('en-IN')})` : ''}`,
                    item.method === 'Cash' ? (item.place || '-') : (item.branch || '-'),
                    item.accountNo || '-',
                    `${amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                ]);
            });

            // Add Grand Total row for Payment
            tableRows.push([
                { content: 'GRAND TOTAL', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: totalCollectedAmt.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos + 10,
                head: [['SL', 'Date', 'Method', 'Bank / Receiver', 'Branch / Place', 'Acc No / Ref', 'Amount']],
                body: tableRows,
                theme: 'grid',
                styles: { fontSize: 9, cellPadding: 2, lineColor: [0, 0, 0], lineWidth: 0.1, textColor: [0, 0, 0] },
                headStyles: { fillColor: [245, 245, 245], fontStyle: 'bold', halign: 'center' },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 10 },
                    1: { cellWidth: 22, halign: 'center' },
                    2: { cellWidth: 20 },
                    3: { cellWidth: 48 },
                    4: { cellWidth: 38 },
                    5: { cellWidth: 34 },
                    6: { halign: 'right', cellWidth: 28 } // Total 200mm
                },
                margin: { left: margin, right: margin }
            });
        }

        // --- Signatures ---
        yPos = doc.lastAutoTable.finalY + 13;
        if (yPos + 15 > pageHeight) {
            doc.addPage();
            yPos = 25;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.line(margin, yPos, margin + sigWidth, yPos);
        doc.text("PREPARED BY", margin + sigWidth / 2, yPos + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, yPos, margin + sigWidth + sigGap + sigWidth, yPos);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + (sigWidth / 2), yPos + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, yPos, pageWidth - margin, yPos);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - (sigWidth / 2), yPos + 5, { align: 'center' });

        const cName = customer?.customerName || customer?.name || 'Customer';
        openPdfDocument(doc, `Customer_Ledger_${cName}_${activeTab || 'All'}`);
    } catch (error) {
        console.error("Customer History PDF Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateCnFHistoryReportPDF = (reportData, agentInfo, filters) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("C&F HISTORY REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        doc.setFontSize(9);

        // Agent Info (Box Style)
        doc.setFont('helvetica', 'bold');
        doc.text("Agent ID", margin, yPos);
        doc.text("Agent Name", margin, yPos + 5);
        doc.text("Contact No.", margin, yPos + 10);

        doc.text(":", margin + 23, yPos);
        doc.text(":", margin + 23, yPos + 5);
        doc.text(":", margin + 23, yPos + 10);

        doc.setFont('helvetica', 'normal');
        doc.text(agentInfo.cnfId || '-', margin + 26, yPos);
        doc.text(agentInfo.name || '-', margin + 26, yPos + 5);
        doc.text(agentInfo.phone || '-', margin + 26, yPos + 10);

        let yOffset = 10;
        if (filters && filters.port) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 26, yPos + yOffset);
        }
        if (filters && filters.lcNo) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 26, yPos + yOffset);
        }
        if (filters && filters.productName) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 26, yPos + yOffset);
        }

        // --- Data Preparation & Totals ---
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
        const tableRows = sortedReportData.map((row, index) => [
            formatDate(row.date),
            row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
            row.importer || '-',
            row.exporter || '-',
            row.product || '-',
            row.port || '-',
            row.truck || '0',
            row.billOfEntry || '-',
            parseFloat(row.qty || 0).toLocaleString('en-US'),
            (row.uom || '').toUpperCase() === 'BOE' ? '-' : parseFloat(row.commission || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
            parseFloat(row.totalCommission || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
        ]);

        const totalTrucks = reportData.reduce((sum, row) => sum + (parseFloat(row.truck) || 0), 0);
        const totalQty = reportData.reduce((sum, row) => sum + (parseFloat(row.qty) || 0), 0);
        const totalCommissionVal = reportData.reduce((sum, row) => sum + (parseFloat(row.totalCommission) || 0), 0);
        const lastRow = sortedReportData[sortedReportData.length - 1];
        const totalBalance = lastRow ? (lastRow.runningBalance || 0) : 0;

        // Right Side: Date Range, Printed On
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const rightColX = pageWidth - margin - 60;

        doc.setFont('helvetica', 'bold');
        doc.text("Printed on", rightColX, yPos);
        doc.text(":", rightColX + 20, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateStr, rightColX + 23, yPos);

        let infoYOffset = 6;
        if (filters.startDate || filters.endDate) {
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range", rightColX, yPos + 6);
            doc.text(":", rightColX + 20, yPos + 6);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, rightColX + 23, yPos + 6);
            infoYOffset += 6;
        }

        // Calculate trucks by port
        const portTrucksMap = {};
        reportData.forEach(row => {
            const portName = (row.port || '-').trim();
            const trucks = parseFloat(row.truck) || 0;
            if (trucks > 0 && portName !== '-') {
                portTrucksMap[portName] = (portTrucksMap[portName] || 0) + trucks;
            }
        });
        const portTrucksList = Object.entries(portTrucksMap).sort((a, b) => b[1] - a[1]);

        // Draw Single Summary Card just below "Printed on" info row
        const cardY = yPos + 1;
        const cardWidth = 60;
        const cardLineHeight = 5;
        const cardHeight = 15 + (portTrucksList.length * cardLineHeight);
        const cardX = (pageWidth - cardWidth) / 2;

        // Draw background/border for the card
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);
        doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

        // Draw card content
        doc.setFontSize(9);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');

        // Draw Port breakdown inside the card first
        let currentY = cardY + 0.5;
        portTrucksList.forEach(([port, trucks]) => {
            currentY += cardLineHeight;
            const formattedPort = port.toUpperCase();
            doc.text(formattedPort, cardX + 3, currentY);
            doc.text(":", cardX + 33, currentY);
            doc.text(trucks.toString(), cardX + 36, currentY);
        });

        // Draw Total Trucks and Total Balance below
        currentY += cardLineHeight;
        doc.text("TOTAL TRUCKS", cardX + 3, currentY);
        doc.text(":", cardX + 33, currentY);
        doc.text(totalTrucks.toString(), cardX + 36, currentY);

        currentY += cardLineHeight;
        doc.text("TOTAL BALANCE", cardX + 3, currentY);
        doc.text(":", cardX + 33, currentY);
        doc.text(totalCommissionVal.toLocaleString('en-IN', { minimumFractionDigits: 2 }), cardX + 36, currentY);

        const totalTableWidth = 18 + 15 + 24 + 24 + 16 + 20 + 12 + 16 + 16 + 16 + 23; // 200mm (Fits well on portrait A4 width of 210mm)
        const tableMargin = (pageWidth - totalTableWidth) / 2;
        const tableStartY = Math.max(yPos + yOffset, cardY + cardHeight) + 6;

        // --- Table ---
        autoTable(doc, {
            startY: tableStartY,
            head: [['Date', 'LC No', 'Importer', 'Exporter', 'Product', 'Port', 'Truck', 'BOE', 'QTY', 'Comm', 'Total']],
            body: tableRows,
            foot: [[
                { content: 'GRAND TOTAL', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } }, // Date, LC, Importer, Exporter, Product, Port
                { content: totalTrucks.toString(), styles: { halign: 'center', fontStyle: 'bold' } },
                '', // BOE No
                { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                '', // Commission rate col
                { content: totalCommissionVal.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9.0,
                cellPadding: 1.2,
                lineColor: [0, 0, 0],
                lineWidth: 0.35,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.35
            },
            footStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.35
            },
            margin: { left: tableMargin, right: tableMargin },
            columnStyles: {
                0: { cellWidth: 18, halign: 'center' }, // Date
                1: { cellWidth: 14, halign: 'center' }, // LC No
                2: { cellWidth: 21, halign: 'left', overflow: 'hidden' }, // Importer
                3: { cellWidth: 21, halign: 'left', overflow: 'hidden' },   // Exporter
                4: { cellWidth: 26, halign: 'left' },   // Product
                5: { cellWidth: 20, halign: 'center', overflow: 'linebreak' }, // Port
                6: { cellWidth: 12, halign: 'center' }, // Trucks
                7: { cellWidth: 16, halign: 'center' }, // BOE No
                8: { cellWidth: 19, halign: 'right' },  // QTY
                9: { cellWidth: 14, halign: 'right' }, // Commission
                10: { cellWidth: 21, halign: 'right', fontStyle: 'bold' }  // Total
            }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 40;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 40;
        }

        const sigWidth = 40;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setLineWidth(0.2);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.setFontSize(8);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - C&F LC WISE REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `CnF_History_Report_${agentInfo?.name || 'Agent'}`);
    } catch (error) {
        console.error("C&F PDF Error:", error);
        alert(`Failed to generate C&F PDF: ${error.message}`);
    }
};

export const generateCnFLCWiseReportPDF = async (reportData = [], agentInfo = {}, filters = {}, historyViewMode = 'earnings') => {
    try {
        if (!reportData || reportData.length === 0) {
            alert("No records available to generate LC Base report.");
            return;
        }

        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

        // --- Configuration ---
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Load company logo (same as Stock Report / P&L)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 45, y, 90, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("C&F LC WISE REPORT", pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} — ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        const filterText = filterParts.join('   |   ');

        // Center: Date Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // --- Info Row & Summary Card ---
        let yPos = y + 8;
        doc.setFontSize(9);
        doc.setTextColor(0, 0, 0);

        // Agent Info (Left Side)
        doc.setFont('helvetica', 'bold');
        doc.text("Agent ID", margin, yPos);
        doc.text("Agent Name", margin, yPos + 5);
        doc.text("Contact No.", margin, yPos + 10);

        doc.text(":", margin + 23, yPos);
        doc.text(":", margin + 23, yPos + 5);
        doc.text(":", margin + 23, yPos + 10);

        doc.setFont('helvetica', 'normal');
        doc.text(agentInfo.cnfId || '-', margin + 26, yPos);
        doc.text(agentInfo.name || '-', margin + 26, yPos + 5);
        doc.text(agentInfo.phone || '-', margin + 26, yPos + 10);

        let yOffset = 10;
        if (filters && filters.port) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 26, yPos + yOffset);
        }
        if (filters && filters.lcNo) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 26, yPos + yOffset);
        }
        if (filters && filters.productName) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 26, yPos + yOffset);
        }

        // --- Group Data by LC ---
        const lcGroupsMap = new Map();
        let totalTrucks = 0;
        let totalQty = 0;
        let totalCommissionVal = 0;

        reportData.forEach(row => {
            const rawLc = (row.lcNo || '').toString().trim();
            const lcKey = (rawLc && rawLc !== '-' && rawLc.toLowerCase() !== 'null' && rawLc.toLowerCase() !== 'undefined') ? rawLc : 'Without LC';

            if (!lcGroupsMap.has(lcKey)) {
                lcGroupsMap.set(lcKey, {
                    lcNo: lcKey,
                    importer: row.importer || '-',
                    exporter: row.exporter || '-',
                    product: row.product || '-',
                    port: row.port || '-',
                    rows: [],
                    totalTrucks: 0,
                    totalQty: 0,
                    totalCommission: 0
                });
            }

            const group = lcGroupsMap.get(lcKey);
            if (group.importer === '-' && row.importer && row.importer !== '-') group.importer = row.importer;
            if (group.exporter === '-' && row.exporter && row.exporter !== '-') group.exporter = row.exporter;
            if (group.product === '-' && row.product && row.product !== '-') group.product = row.product;
            if (group.port === '-' && row.port && row.port !== '-') group.port = row.port;

            const trucks = parseFloat(row.truck) || 0;
            const qty = parseFloat(row.qty) || 0;
            const comm = parseFloat(row.totalCommission !== undefined ? row.totalCommission : (row.billingAmount !== undefined ? row.billingAmount : (row.amount || 0))) || 0;

            group.rows.push(row);
            group.totalTrucks += trucks;
            group.totalQty += qty;
            group.totalCommission += comm;

            totalTrucks += trucks;
            totalQty += qty;
            totalCommissionVal += comm;
        });

        const lcGroups = Array.from(lcGroupsMap.values());
        // Sort groups: LCs chronologically or alphanumerically, Without LC at the end
        lcGroups.sort((a, b) => {
            if (a.lcNo === 'Without LC') return 1;
            if (b.lcNo === 'Without LC') return -1;
            const d1 = a.rows[0]?.date ? new Date(a.rows[0].date).getTime() : 0;
            const d2 = b.rows[0]?.date ? new Date(b.rows[0].date).getTime() : 0;
            if (d1 !== d2) return d1 - d2;
            return a.lcNo.localeCompare(b.lcNo, undefined, { numeric: true, sensitivity: 'base' });
        });

        // Port Truck Distribution
        const portTrucksMap = {};
        reportData.forEach(row => {
            const portName = (row.port || '-').trim();
            const trucks = parseFloat(row.truck) || 0;
            if (trucks > 0 && portName !== '-') {
                portTrucksMap[portName] = (portTrucksMap[portName] || 0) + trucks;
            }
        });
        const portTrucksList = Object.entries(portTrucksMap).sort((a, b) => b[1] - a[1]);

        // Draw Single Summary Card (Middle)
        const cardY = yPos - 1;
        const cardWidth = 65;
        const cardLineHeight = 5;
        const cardHeight = 20 + (portTrucksList.length * cardLineHeight);
        const cardX = (pageWidth - cardWidth) / 2;

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);
        doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

        doc.setFontSize(9);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');

        let currentY = cardY + 0.5;
        portTrucksList.forEach(([port, trucks]) => {
            currentY += cardLineHeight;
            const formattedPort = port.toUpperCase();
            doc.text(formattedPort, cardX + 3, currentY);
            doc.text(":", cardX + 36, currentY);
            doc.text(trucks.toString(), cardX + 39, currentY);
        });

        currentY += cardLineHeight;
        doc.text("TOTAL LCS", cardX + 3, currentY);
        doc.text(":", cardX + 36, currentY);
        doc.text(lcGroups.length.toString(), cardX + 39, currentY);

        currentY += cardLineHeight;
        doc.text("TOTAL TRUCKS", cardX + 3, currentY);
        doc.text(":", cardX + 36, currentY);
        doc.text(totalTrucks.toString(), cardX + 39, currentY);

        currentY += cardLineHeight;
        doc.text("TOTAL BALANCE", cardX + 3, currentY);
        doc.text(":", cardX + 36, currentY);
        doc.text(totalCommissionVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), cardX + 39, currentY);

        const totalTableWidth = 17 + 17 + 26 + 24 + 26 + 18 + 12 + 20 + 16 + 24; // 200mm
        const tableMargin = (pageWidth - totalTableWidth) / 2;
        const tableStartY = Math.max(yPos + yOffset, cardY + cardHeight) + 6;

        // --- Build AutoTable Body with LC Group Headers and Subtotals ---
        const tableRows = [];

        lcGroups.forEach(group => {
            // Sort rows inside group chronologically
            group.rows.sort((a, b) => {
                const d1 = new Date(a.date || 0).getTime();
                const d2 = new Date(b.date || 0).getTime();
                if (d1 !== d2) return d1 - d2;
                return (a.createdAt || a._id || 0) > (b.createdAt || b._id || 0) ? 1 : -1;
            });

            // 1. Group Header Row
            tableRows.push([
                {
                    content: `LC NO: ${group.lcNo}   |   Importer: ${group.importer}   |   Product: ${group.product}   |   Port: ${group.port}`,
                    colSpan: 10,
                    styles: {
                        fillColor: [230, 240, 255],
                        textColor: [10, 45, 110],
                        fontStyle: 'bold',
                        halign: 'center',
                        cellPadding: 1.5,
                        fontSize: 8.5
                    }
                }
            ]);

            // 2. Column Head Row (placed below LC Header Banner)
            tableRows.push([
                { content: 'Date', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'BOE No', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Importer', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Exporter', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Product', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Port', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Truck', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'QTY', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Rate', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
                { content: 'Total', styles: { fontStyle: 'bold', halign: 'center', fillColor: [240, 240, 240], textColor: [0, 0, 0] } }
            ]);

            // 3. Transaction Rows
            group.rows.forEach(row => {
                const rateVal = row.commission !== undefined ? row.commission : (row.rate || 0);
                const commVal = row.totalCommission !== undefined ? row.totalCommission : (row.billingAmount !== undefined ? row.billingAmount : (row.amount || 0));

                tableRows.push([
                    formatDate(row.date),
                    row.billOfEntry || '-',
                    row.importer || '-',
                    row.exporter || '-',
                    row.product || '-',
                    row.port || '-',
                    row.truck || '0',
                    parseFloat(row.qty || 0).toLocaleString('en-US'),
                    (row.uom || '').toUpperCase() === 'BOE' ? '-' : (parseFloat(rateVal) || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
                    (parseFloat(commVal) || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
                ]);
            });

            // 4. LC Subtotal Row
            tableRows.push([
                {
                    content: `Subtotal for LC: ${group.lcNo}`,
                    colSpan: 6,
                    styles: {
                        fillColor: [248, 249, 250],
                        fontStyle: 'bold',
                        halign: 'right',
                        textColor: [0, 0, 0]
                    }
                },
                {
                    content: group.totalTrucks.toString(),
                    styles: {
                        fillColor: [248, 249, 250],
                        fontStyle: 'bold',
                        halign: 'center',
                        textColor: [0, 0, 0]
                    }
                },
                {
                    content: group.totalQty.toLocaleString('en-US'),
                    styles: {
                        fillColor: [248, 249, 250],
                        fontStyle: 'bold',
                        halign: 'right',
                        textColor: [0, 0, 0]
                    }
                },
                {
                    content: '',
                    styles: {
                        fillColor: [248, 249, 250]
                    }
                },
                {
                    content: group.totalCommission.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    styles: {
                        fillColor: [248, 249, 250],
                        fontStyle: 'bold',
                        halign: 'right',
                        textColor: [0, 0, 0]
                    }
                }
            ]);

            // 5. Gap after every LC
            tableRows.push([
                {
                    content: '',
                    colSpan: 10,
                    styles: {
                        cellPadding: 1.8,
                        fillColor: [255, 255, 255],
                        lineWidth: 0,
                        lineColor: [255, 255, 255]
                    }
                }
            ]);
        });

        // --- Render Main Grouped Table ---
        autoTable(doc, {
            startY: tableStartY,
            body: tableRows,
            foot: [[
                { content: `GRAND TOTAL (${lcGroups.length} ${lcGroups.length === 1 ? 'LC' : 'LCs'})`, colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalTrucks.toString(), styles: { halign: 'center', fontStyle: 'bold' } },
                { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                '',
                { content: totalCommissionVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 8.5,
                cellPadding: 1.2,
                lineColor: [0, 0, 0],
                lineWidth: 0.35,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.35
            },
            footStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.35
            },
            margin: { left: tableMargin, right: tableMargin },
            columnStyles: {
                0: { cellWidth: 17, halign: 'center' }, // Date
                1: { cellWidth: 17, halign: 'center' }, // BOE No
                2: { cellWidth: 26, halign: 'left', overflow: 'hidden' }, // Importer
                3: { cellWidth: 24, halign: 'left', overflow: 'hidden' }, // Exporter
                4: { cellWidth: 26, halign: 'left', overflow: 'hidden' }, // Product
                5: { cellWidth: 18, halign: 'center', overflow: 'linebreak' }, // Port
                6: { cellWidth: 12, halign: 'center' }, // Truck
                7: { cellWidth: 20, halign: 'right' },  // QTY
                8: { cellWidth: 16, halign: 'right' }, // Rate
                9: { cellWidth: 24, halign: 'right', fontStyle: 'bold' }  // Total
            }
        });

        // --- Optional LC Summary Breakdown (when multiple LCs exist) ---
        if (lcGroups.length > 1) {
            let nextStartY = doc.lastAutoTable.finalY + 8;
            if (nextStartY + 35 > pageHeight) {
                doc.addPage();
                nextStartY = 20;
            }

            doc.setFontSize(10);
            doc.setFont('helvetica', 'bold');
            doc.text("LC SUMMARY BREAKDOWN", margin, nextStartY);

            const summaryBody = lcGroups.map((group, index) => [
                index + 1,
                group.lcNo,
                group.importer || '-',
                group.product || '-',
                group.port || '-',
                group.totalTrucks.toString(),
                group.totalQty.toLocaleString('en-US'),
                group.totalCommission.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            ]);

            autoTable(doc, {
                startY: nextStartY + 3,
                head: [['Sl', 'LC Number', 'Importer', 'Product', 'Port', 'Trucks', 'QTY', 'Total (Tk)']],
                body: summaryBody,
                foot: [[
                    { content: 'TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalTrucks.toString(), styles: { halign: 'center', fontStyle: 'bold' } },
                    { content: totalQty.toLocaleString('en-US'), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalCommissionVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
                ]],
                theme: 'plain',
                showFoot: 'lastPage',
                styles: {
                    fontSize: 8.5,
                    cellPadding: 1.2,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.35,
                    textColor: [0, 0, 0],
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    lineWidth: 0.35
                },
                footStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    lineWidth: 0.35
                },
                margin: { left: tableMargin, right: tableMargin },
                columnStyles: {
                    0: { cellWidth: 10, halign: 'center' },
                    1: { cellWidth: 26, halign: 'center', fontStyle: 'bold' },
                    2: { cellWidth: 35, halign: 'left', overflow: 'hidden' },
                    3: { cellWidth: 35, halign: 'left', overflow: 'hidden' },
                    4: { cellWidth: 22, halign: 'center' },
                    5: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
                    6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
                    7: { cellWidth: 30, halign: 'right', fontStyle: 'bold' }
                }
            });
        }

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 15;
        if (finalY + 15 > pageHeight - margin) {
            doc.addPage();
            finalY = 25;
        }

        const sigWidth = 40;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setLineWidth(0.2);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.setFontSize(8);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - C&F LC WISE REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `CnF_LC_Wise_Report_${agentInfo?.name || 'Agent'}_${historyViewMode || 'All'}`);
    } catch (error) {
        console.error("C&F LC-Wise PDF Error:", error);
        alert(`Failed to generate C&F LC-Wise PDF: ${error.message}`);
    }
};


export const generateCnFExpenseReportPDF = (reportData, agentInfo, filters) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Header
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("LC EXPENSE REPORT", pageWidth / 2, 34, { align: 'center' });

        let yPos = 47;
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Agent ID", margin, yPos);
        doc.text("Agent Name", margin, yPos + 5);
        doc.text("Contact No.", margin, yPos + 10);

        doc.text(":", margin + 23, yPos);
        doc.text(":", margin + 23, yPos + 5);
        doc.text(":", margin + 23, yPos + 10);

        doc.setFont('helvetica', 'normal');
        doc.text(agentInfo.cnfId || '-', margin + 26, yPos);
        doc.text(agentInfo.name || '-', margin + 26, yPos + 5);
        doc.text(agentInfo.phone || '-', margin + 26, yPos + 10);

        let yOffset = 10;
        if (filters && filters.port) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 26, yPos + yOffset);
        }
        if (filters && filters.lcNo) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 26, yPos + yOffset);
        }
        if (filters && filters.productName) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 26, yPos + yOffset);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const rightColX = pageWidth - margin - 60;

        doc.setFont('helvetica', 'bold');
        doc.text("Printed on", rightColX, yPos);
        doc.text(":", rightColX + 20, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateStr, rightColX + 23, yPos);

        if (filters.startDate || filters.endDate) {
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range", rightColX, yPos + 6);
            doc.text(":", rightColX + 20, yPos + 6);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, rightColX + 23, yPos + 6);
        }

        const tableRows = reportData.map((row) => [
            formatDate(row.date),
            row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
            row.importer || '-',
            row.product || '-',
            row.port || '-',
            parseFloat(row.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })
        ]);

        const totalAmount = reportData.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0);

        autoTable(doc, {
            startY: yPos + yOffset + 9,
            head: [['Billing Date', 'LC No', 'Importer', 'Product', 'Port', 'Amount']],
            body: tableRows,
            foot: [[
                { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9.5,
                cellPadding: 2,
                lineColor: [0, 0, 0],
                lineWidth: 0.15,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.15
            },
            footStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.15
            },
            margin: { left: margin, right: margin },
            columnStyles: {
                0: { cellWidth: 25, halign: 'center' },
                1: { cellWidth: 30, halign: 'center' },
                2: { cellWidth: 40, halign: 'left' },
                3: { cellWidth: 40, halign: 'left' },
                4: { cellWidth: 25, halign: 'center' },
                5: { cellWidth: 30, halign: 'right' }
            }
        });

        let finalY = doc.lastAutoTable.finalY + 40;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 40;
        }

        const sigWidth = 40;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setLineWidth(0.2);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.setFontSize(8);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `CnF_Expense_Report_${agentInfo?.name || 'Agent'}`);
    } catch (error) {
        console.error("PDF Generation Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateCnFAgentListReportPDF = (agents, moduleType) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        const reportTitle = `${moduleType ? moduleType + ' ' : ''}C&F AGENT REPORT`;
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 50, 29, 100, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text(reportTitle, pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Total Agents:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(String(agents.length), margin + 24, yPos);

        doc.setFont('helvetica', 'bold');
        doc.text("Printed on:", pageWidth - margin - 50, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateStr, pageWidth - margin, yPos, { align: 'right' });

        // --- Table ---
        let grandTotal = 0;

        const tableRows = agents.map((agent, index) => {
            const balance = parseFloat(agent.totalBalance) || 0;
            grandTotal += balance;
            return [
                index + 1,
                agent.cnfId || '-',
                agent.name || '-',
                agent.contactPerson || '-',
                agent.phone || '-',
                balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            ];
        });

        // Grand total row
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240], textColor: [0, 0, 0] } },
            { content: grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240], textColor: [0, 0, 0] } }
        ]);

        autoTable(doc, {
            startY: yPos + 10,
            head: [['SL', 'ID', 'Name', 'Contact Person', 'Phone', 'Total Balance']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 3,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                fontStyle: 'bold',
                halign: 'center'
            },
            columnStyles: {
                0: { cellWidth: 14, halign: 'center' },   // SL
                1: { cellWidth: 24 },                     // ID
                2: { cellWidth: 54 },                     // Name
                3: { cellWidth: 33 },                     // Contact
                4: { cellWidth: 35 },                     // Phone
                5: { cellWidth: 30, halign: 'right' }     // Total Balance
            },
            margin: { left: margin, right: margin }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 30;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 30;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `CnF_Agent_List_Report_${moduleType || 'All'}`);

    } catch (error) {
        console.error("C&F Agent List PDF Error:", error);
        alert(`Failed to generate C&F Agent List PDF: ${error.message}`);
    }
};

export const generateCnFPaymentsListReportPDF = (payments = [], filters = {}, dateStr = '') => {
    try {
        const doc = new jsPDF('p', 'mm', 'a4');

        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("C&F PAYMENT REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 44;
        doc.setFontSize(9.5);

        doc.setFont('helvetica', 'bold');
        doc.text("Total Records:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text((payments.length || 0).toString(), margin + 28, yPos);

        doc.text(`Printed on: ${dateStr || formatDate(new Date().toISOString())}`, pageWidth - margin, yPos, { align: 'right' });

        if (filters?.cnfName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("C&F Agent:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.cnfName, margin + 28, yPos);
        }

        if (filters?.type || filters?.cnfType) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Type:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.type || filters.cnfType, margin + 28, yPos);
        }

        if (filters?.startDate || filters?.endDate) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters?.startDate)} to ${formatDate(filters?.endDate)}`, margin + 28, yPos);
        }

        const tableRows = [];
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

            tableRows.push([
                index + 1,
                formatDate(p.date),
                p.cnfName || '-',
                p.cnfType || '-',
                p.method || '-',
                refBank + billRange,
                amt > 0 ? amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                disc > 0 ? disc.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'
            ]);
        });

        autoTable(doc, {
            startY: yPos + 6,
            head: [['SL', 'Date', 'C&F Agent', 'Type', 'Method', 'Reference / Bank', 'Amount (Tk)', 'Discount (Tk)']],
            body: tableRows,
            foot: [[
                { content: 'GRAND TOTAL', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9,
                cellPadding: { top: 2, bottom: 2, left: 2.5, right: 2.5 },
                minCellHeight: 6.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.2,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 9,
                cellPadding: { top: 2.5, bottom: 2.5, left: 2.5, right: 2.5 }
            },
            footStyles: {
                fillColor: [245, 245, 245],
                fontStyle: 'bold',
                fontSize: 9,
                cellPadding: { top: 2.5, bottom: 2.5, left: 2.5, right: 2.5 }
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 10 },
                1: { halign: 'center', cellWidth: 25 },
                2: { halign: 'left', cellWidth: 34 },
                3: { halign: 'center', cellWidth: 16 },
                4: { halign: 'center', cellWidth: 16 },
                5: { halign: 'left', cellWidth: 44 },
                6: { halign: 'right', cellWidth: 26 },
                7: { halign: 'right', cellWidth: 24 }
            },
            margin: { left: margin, right: margin, bottom: 20 },
            didDrawPage: (data) => {
                const pageCount = doc.internal.getNumberOfPages();
                doc.setFontSize(8);
                doc.setFont('helvetica', 'normal');
                doc.text(
                    `Page ${data.pageNumber} of ${pageCount}`,
                    pageWidth - margin,
                    pageHeight - 8,
                    { align: 'right' }
                );
            }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 25 : yPos + 30;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 30;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `CnF_Payments_List_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (error) {
        console.error("C&F Payment Report PDF Generation Error:", error);
        alert(`Failed to generate C&F Payment Report PDF: ${error.message}`);
    }
};

export const generateCnFPaymentReportPDF = (reportData, agentInfo, filters) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Header
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("C&F PAYMENT REPORT", pageWidth / 2, 34, { align: 'center' });

        let yPos = 47;
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Agent ID", margin, yPos);
        doc.text("Agent Name", margin, yPos + 5);
        doc.text("Contact No.", margin, yPos + 10);

        doc.text(":", margin + 23, yPos);
        doc.text(":", margin + 23, yPos + 5);
        doc.text(":", margin + 23, yPos + 10);

        doc.setFont('helvetica', 'normal');
        doc.text(agentInfo.cnfId || '-', margin + 26, yPos);
        doc.text(agentInfo.name || '-', margin + 26, yPos + 5);
        doc.text(agentInfo.phone || '-', margin + 26, yPos + 10);

        let yOffset = 10;
        if (filters && filters.port) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 26, yPos + yOffset);
        }
        if (filters && filters.lcNo) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 26, yPos + yOffset);
        }
        if (filters && filters.productName) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 26, yPos + yOffset);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const rightColX = pageWidth - margin - 60;

        doc.setFont('helvetica', 'bold');
        doc.text("Printed on", rightColX, yPos);
        doc.text(":", rightColX + 20, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateStr, rightColX + 23, yPos);

        if (filters.startDate || filters.endDate) {
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range", rightColX, yPos + 6);
            doc.text(":", rightColX + 20, yPos + 6);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, rightColX + 23, yPos + 6);
        }

        const tableRows = reportData.map((row) => [
            formatDate(row.date),
            row.method || '-',
            (() => {
                let bDetail = row.bankName || '';
                if (bDetail) {
                    if (row.branch) bDetail += ` (${row.branch})`;
                    if (row.accountNo) bDetail += ` [A/C: ${row.accountNo}]`;
                }
                return bDetail ? (row.reference ? `${row.reference} / ${bDetail}` : bDetail) : (row.reference || '-');
            })(),
            parseFloat(row.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }),
            parseFloat(row.discount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })
        ]);

        const totalAmount = reportData.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0);
        const totalDiscount = reportData.reduce((sum, row) => sum + (parseFloat(row.discount) || 0), 0);

        autoTable(doc, {
            startY: yPos + yOffset + 9,
            head: [['Date', 'Method', 'Reference / Bank', 'Amount', 'Discount']],
            body: tableRows,
            foot: [[
                { content: 'GRAND TOTAL', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ]],
            theme: 'plain',
            showFoot: 'lastPage',
            styles: {
                fontSize: 9.5,
                cellPadding: 2,
                lineColor: [0, 0, 0],
                lineWidth: 0.15,
                textColor: [0, 0, 0],
                valign: 'middle'
            },
            headStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.15
            },
            footStyles: {
                fillColor: [240, 240, 240],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.15
            },
            margin: { left: margin, right: margin },
            columnStyles: {
                0: { cellWidth: 30, halign: 'center' },
                1: { cellWidth: 40, halign: 'center' },
                2: { cellWidth: 55, halign: 'left' },
                3: { cellWidth: 35, halign: 'right' },
                4: { cellWidth: 30, halign: 'right' }
            }
        });

        let finalY = doc.lastAutoTable.finalY + 40;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 40;
        }

        const sigWidth = 40;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setLineWidth(0.2);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.setFontSize(8);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `CnF_Payment_Report_${agentInfo?.name || 'Agent'}`);
    } catch (error) {
        console.error("PDF Generation Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateCnFAllReportPDF = (reportData, agentInfo, filters) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Header
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("C&F COMPLETE LEDGER", pageWidth / 2, 34, { align: 'center' });

        let yPos = 47;
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Agent ID", margin, yPos);
        doc.text("Agent Name", margin, yPos + 5);
        doc.text("Contact No.", margin, yPos + 10);

        doc.text(":", margin + 23, yPos);
        doc.text(":", margin + 23, yPos + 5);
        doc.text(":", margin + 23, yPos + 10);

        doc.setFont('helvetica', 'normal');
        doc.text(agentInfo.cnfId || '-', margin + 26, yPos);
        doc.text(agentInfo.name || '-', margin + 26, yPos + 5);
        doc.text(agentInfo.phone || '-', margin + 26, yPos + 10);

        let yOffset = 10;
        if (filters && filters.port) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 26, yPos + yOffset);
        }
        if (filters && filters.lcNo) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 26, yPos + yOffset);
        }
        if (filters && filters.productName) {
            yOffset += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product", margin, yPos + yOffset);
            doc.text(":", margin + 23, yPos + yOffset);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 26, yPos + yOffset);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const rightColX = pageWidth - margin - 60;

        doc.setFont('helvetica', 'bold');
        doc.text("Printed on", rightColX, yPos);
        doc.text(":", rightColX + 20, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(dateStr, rightColX + 23, yPos);

        if (filters.startDate || filters.endDate) {
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range", rightColX, yPos + 6);
            doc.text(":", rightColX + 20, yPos + 6);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, rightColX + 23, yPos + 6);
        }

        const isBdCnf = Boolean(agentInfo?.isBdCnf || agentInfo?.type === 'BD' || String(agentInfo?.cnfId || '').toUpperCase().startsWith('BD'));
        const fmtAmt = (val) => (parseFloat(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        const totalBilling = reportData.reduce((sum, row) => sum + (parseFloat(row.billingAmount) || 0), 0);
        const totalAmount = reportData.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0);
        const totalDiscount = reportData.reduce((sum, row) => sum + (parseFloat(row.discount) || 0), 0);
        const totalQty = reportData.reduce((sum, row) => sum + (parseFloat(row.qty) || 0), 0);
        const totalTrucks = reportData.reduce((sum, row) => {
            const raw = (row.truckCount !== undefined && row.truckCount !== null && row.truckCount !== '' && row.truckCount !== '-' && row.truckCount !== 0 && row.truckCount !== '0')
                ? row.truckCount
                : row.truck;
            const val = parseFloat(raw);
            return sum + (!isNaN(val) ? val : 0);
        }, 0);
        const lastBalance = reportData.length > 0 ? reportData[reportData.length - 1].runningBalance : 0;

        if (isBdCnf) {
            const bdRows = reportData.map((row) => {
                const isPayment = row.type === 'payment';
                const rawTruck = (row.truckCount !== undefined && row.truckCount !== null && row.truckCount !== '' && row.truckCount !== '-' && row.truckCount !== 0 && row.truckCount !== '0')
                    ? row.truckCount
                    : (row.truck && row.truck !== '-' ? row.truck : '-');
                const truckDisplay = rawTruck !== '-' ? String(rawTruck) : '-';
                const qtyNum = parseFloat(row.qty) || 0;

                const refOrLc = isPayment
                    ? ((row.reference && row.reference !== '-') ? String(row.reference) : '-')
                    : (row.lcNo ? String(row.lcNo) : '-');

                let particulars = '-';
                if (isPayment) {
                    const paymentTitle = row.bankName
                        ? `${row.method || 'Payment'} (${row.bankName}${row.branch ? ` - ${row.branch}` : ''})`
                        : `${row.method || 'Cash'} Payment`;
                    const subLine = [row.accountNo ? `A/C: ${row.accountNo}` : null, row.remarks].filter(Boolean).join(' • ');
                    particulars = `[Payment] ${paymentTitle}${subLine ? `\n${subLine}` : ''}`;
                } else {
                    const sourceTag = row.source || (row.type === 'expense' ? 'LC Bill' : 'LC');
                    const statusPart = row.paymentStatus ? ` (${row.paymentStatus})` : '';
                    const impLine = (row.importer && row.importer !== '-') ? `\n${row.importer}` : '';
                    particulars = `[${sourceTag}] ${row.product || '-'}${statusPart}${impLine}`;
                }

                return [
                    formatDate(row.date),
                    refOrLc,
                    particulars,
                    !isPayment ? (row.port || '-') : '-',
                    !isPayment ? truckDisplay : '-',
                    !isPayment ? (qtyNum > 0 ? `${qtyNum.toLocaleString('en-US')} kg` : (row.qty && row.qty !== '-' ? `${row.qty}` : '-')) : '-',
                    (parseFloat(row.billingAmount) || 0) > 0 ? fmtAmt(row.billingAmount) : '-',
                    (parseFloat(row.amount) || 0) > 0 ? fmtAmt(row.amount) : '-',
                    (parseFloat(row.discount) || 0) > 0 ? fmtAmt(row.discount) : '-',
                    fmtAmt(row.runningBalance)
                ];
            });

            const bdTableWidth = 20 + 28 + 73 + 18 + 14 + 26 + 26 + 26 + 22 + 28; // 281mm
            const bdMargin = Math.max(5, (pageWidth - bdTableWidth) / 2);

            autoTable(doc, {
                startY: yPos + yOffset + 9,
                head: [['Date', 'Ref / LC No', 'Particulars', 'Port', 'Truck', 'Qty', 'Bill / Credit (+)', 'Paid / Debit (-)', 'Discount', 'Balance']],
                body: bdRows,
                foot: [[
                    { content: 'GRAND TOTAL', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalTrucks > 0 ? totalTrucks.toLocaleString('en-US') : '-', styles: { halign: 'center', fontStyle: 'bold' } },
                    { content: totalQty > 0 ? `${totalQty.toLocaleString('en-US')} kg` : '-', styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: fmtAmt(totalBilling), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: fmtAmt(totalAmount), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: fmtAmt(totalDiscount), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: fmtAmt(lastBalance), styles: { halign: 'right', fontStyle: 'bold' } }
                ]],
                theme: 'plain',
                showFoot: 'lastPage',
                styles: {
                    fontSize: 8.5,
                    cellPadding: 1.5,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    valign: 'middle',
                    lineWidth: 0.1
                },
                footStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    lineWidth: 0.1
                },
                margin: { left: bdMargin, right: bdMargin },
                columnStyles: {
                    0: { cellWidth: 20, halign: 'center' },
                    1: { cellWidth: 28, halign: 'center' },
                    2: { cellWidth: 73, halign: 'left' },
                    3: { cellWidth: 18, halign: 'center' },
                    4: { cellWidth: 14, halign: 'center' },
                    5: { cellWidth: 26, halign: 'right' },
                    6: { cellWidth: 26, halign: 'right' },
                    7: { cellWidth: 26, halign: 'right' },
                    8: { cellWidth: 22, halign: 'right' },
                    9: { cellWidth: 28, halign: 'right', fontStyle: 'bold' }
                }
            });
        } else {
            const tableRows = reportData.map((row) => {
                const rawTruck = (row.truckCount !== undefined && row.truckCount !== null && row.truckCount !== '' && row.truckCount !== '-' && row.truckCount !== 0 && row.truckCount !== '0')
                    ? row.truckCount
                    : (row.truck && row.truck !== '-' ? row.truck : '-');
                const qtyNum = parseFloat(row.qty) || 0;
                const truckDisplay = rawTruck !== '-' ? String(rawTruck) : '-';

                return [
                    formatDate(row.date),
                    row.lcNo ? (row.lcNo.toString().length > 5 ? row.lcNo.toString().slice(-5) : row.lcNo.toString()) : '-',
                    row.importer || '-',
                    row.product || '-',
                    row.port || '-',
                    qtyNum > 0 ? `${qtyNum.toLocaleString('en-US')} kg` : (row.qty && row.qty !== '-' ? `${row.qty}` : '-'),
                    truckDisplay,
                    row.billingAmount > 0 ? row.billingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-',
                    (() => {
                        let bDetail = row.bankName || '';
                        if (bDetail) {
                            if (row.branch) bDetail += ` (${row.branch})`;
                            if (row.accountNo) bDetail += ` [A/C: ${row.accountNo}]`;
                        }
                        return bDetail ? (row.reference ? `${row.reference} / ${bDetail}` : bDetail) : (row.reference || '-');
                    })(),
                    row.amount > 0 ? row.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-',
                    row.discount > 0 ? row.discount.toLocaleString('en-IN', { minimumFractionDigits: 2 }) : '-',
                    row.runningBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })
                ];
            });

            const totalTableWidth = 18 + 24 + 25 + 20 + 20 + 20 + 12 + 20 + 18 + 44 + 20 + 20 + 20; // 281mm (fits landscape A4 page width of 297mm)
            const tableMargin = Math.max(5, (pageWidth - totalTableWidth) / 2);

            autoTable(doc, {
                startY: yPos + yOffset + 9,
                head: [['Date', 'LC No', 'Importer', 'Product', 'Port', 'QTY', 'Truck', 'Billing Amt', 'Method', 'Reference / Bank', 'Amount', 'Discount', 'Balance']],
                body: tableRows,
                foot: [[
                    { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalQty > 0 ? `${totalQty.toLocaleString('en-US')} kg` : '-', styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalTrucks > 0 ? totalTrucks.toString() : '-', styles: { halign: 'center', fontStyle: 'bold' } },
                    { content: totalBilling.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                    '',
                    '',
                    { content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: totalDiscount.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                    { content: lastBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
                ]],
                theme: 'plain',
                showFoot: 'lastPage',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.5,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    valign: 'middle',
                    lineWidth: 0.1
                },
                footStyles: {
                    fillColor: [240, 240, 240],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    lineWidth: 0.1
                },
                margin: { left: tableMargin, right: tableMargin },
                columnStyles: {
                    0: { cellWidth: 20, halign: 'center' }, // Date
                    1: { cellWidth: 15, halign: 'center' }, // LC No
                    2: { cellWidth: 25, halign: 'left', overflow: 'hidden' }, // Importer (Hide overlap)
                    3: { cellWidth: 26, halign: 'left' }, // Product
                    4: { cellWidth: 20, halign: 'center' }, // Port
                    5: { cellWidth: 20, halign: 'right' }, // QTY
                    6: { cellWidth: 12, halign: 'center' }, // Truck
                    7: { cellWidth: 20, halign: 'right' }, // Billing Amt
                    8: { cellWidth: 18, halign: 'center' }, // Method
                    9: { cellWidth: 50, halign: 'left' }, // Reference / Bank
                    10: { cellWidth: 20, halign: 'right' }, // Amount
                    11: { cellWidth: 20, halign: 'right' }, // Discount
                    12: { cellWidth: 20, halign: 'right', fontStyle: 'bold' } // Balance
                }
            });
        }

        let finalY = doc.lastAutoTable.finalY + 40;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 40;
        }

        const sigWidth = 40;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setLineWidth(0.2);
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.setFontSize(8);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `CnF_All_Report_${agentInfo?.name || 'Agent'}`);
    } catch (error) {
        console.error("PDF Generation Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateLcBillHistoryReportPDF = (reportData, bankName, filters = {}) => {
    try {
        const doc = new jsPDF();
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text("LC BILL HISTORY REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        doc.setFontSize(10);

        doc.setFont('helvetica', 'bold');
        doc.text("Bank Name:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(bankName || '-', margin + 25, yPos);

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

        if (dateRangeStr) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(dateRangeStr, margin + 25, yPos);
        }

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, 47, { align: 'right' });

        // Calculate Totals
        const totalMarginPaid = reportData.reduce((s, r) => s + (parseFloat(r.marginPaid) || 0), 0);
        const totalMarginReturn = reportData.reduce((s, r) => s + (parseFloat(r.marginReturn) || 0), 0);
        const totalBankPaid = reportData.reduce((s, r) => s + (parseFloat(r.bankPaid) || 0), 0);

        // Draw Summary Card
        const cardY = yPos + 6;
        const cardWidth = 72;
        const cardLineHeight = 5;
        const cardHeight = 19; // 3 items: Margin Paid, Margin Return, Bank Charge
        const cardX = (pageWidth - cardWidth) / 2;

        // Draw background/border for the card
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);
        doc.rect(cardX, cardY, cardWidth, cardHeight, 'S');

        // Draw card content
        doc.setFontSize(8.5);
        doc.setTextColor(0);
        doc.setFont('helvetica', 'bold');

        let currentY = cardY + 1.5;

        currentY += cardLineHeight;
        doc.text("TOTAL MARGIN PAID", cardX + 4, currentY);
        doc.text(":", cardX + 42, currentY);
        doc.text(`TK ${totalMarginPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, cardX + 45, currentY);

        currentY += cardLineHeight;
        doc.text("TOTAL MARGIN RETURN", cardX + 4, currentY);
        doc.text(":", cardX + 42, currentY);
        doc.text(`TK ${totalMarginReturn.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, cardX + 45, currentY);

        currentY += cardLineHeight;
        doc.text("TOTAL BANK CHARGE", cardX + 4, currentY);
        doc.text(":", cardX + 42, currentY);
        doc.text(`TK ${totalBankPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, cardX + 45, currentY);

        // --- Table ---
        const tableRows = reportData.map((row, idx) => [
            idx + 1,
            formatDate(row.date),
            row.lcNo && row.lcNo.length > 6 ? row.lcNo.slice(-6) : (row.lcNo || '-'),
            row.importer || '-',
            row.billType || '-',
            row.marginPaid > 0 ? `${row.marginPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-',
            row.marginReturn > 0 ? `${row.marginReturn.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-',
            row.bankPaid > 0 ? `${row.bankPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'
        ]);

        // Add Grand Total
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalMarginPaid > 0 ? `${totalMarginPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalMarginReturn > 0 ? `${totalMarginReturn.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: totalBankPaid > 0 ? `${totalBankPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
        ]);

        // Center table: total col widths = 8+18+24+36+32+27+27+26 = 198
        const tableColWidths = 8 + 18 + 24 + 36 + 32 + 27 + 27 + 26;
        const tableLeftMargin = (pageWidth - tableColWidths) / 2;

        autoTable(doc, {
            startY: cardY + cardHeight + 5,
            head: [['SL', 'Date', 'LC No', 'Importer', 'Bill Type', 'Margin Paid', 'Margin Return', 'Bank Charge']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center'
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },   // SL
                1: { cellWidth: 20, halign: 'center' },  // Date
                2: { cellWidth: 15, halign: 'center' },  // LC No
                3: { cellWidth: 36, overflow: 'hidden' },                    // Importer
                4: { cellWidth: 32, halign: 'center' },  // Bill Type
                5: { cellWidth: 27, halign: 'right' },   // Margin Paid
                6: { cellWidth: 27, halign: 'right' },   // Margin Return
                7: { cellWidth: 26, halign: 'right' }    // Bank Charge
            },
            margin: { left: tableLeftMargin, right: tableLeftMargin }
        });

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 30;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 30;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `LC_Bill_History_Report_${bankName || 'All_Banks'}`);
    } catch (error) {
        console.error("LC Bill History Report PDF Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateLCManagementReportPDF = (reportData, totals, searchQuery = '', filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Header info
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator line
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title Box
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("LC MANAGEMENT REPORT", pageWidth / 2, 34, { align: 'center' });

        // Info row
        // Info row
        let yPos = 47;
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${currentDateStr}`, pageWidth - margin, yPos, { align: 'right' });

        // Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
        doc.text(`${start} to ${end}`, margin + 25, yPos);

        // Search Query
        if (searchQuery) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Search:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`"${searchQuery}"`, margin + 25, yPos);
        }

        // Importer
        if (filters.importerName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Importer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.importerName, margin + 25, yPos);
        }

        // Exporter
        if (filters.exporterName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Exporter:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.exporterName, margin + 25, yPos);
        }

        // Port
        if (filters.port) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 25, yPos);
        }

        // Product
        if (filters.productName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 25, yPos);
        }

        // Bank
        if (filters.bankName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Bank:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.bankName, margin + 25, yPos);
        }

        // Data Preparation
        const tableHeaders = [
            ['Date', 'L.S. Date', 'LC No', 'Importer', 'Exporter', 'Bank', 'Port', 'Product', 'Quantity', 'LC Receive', 'LC Balance', 'Bill Value', 'Total Value', 'Expense']
        ];

        const tableRows = reportData.map(record => [
            formatDate(record.openingDate),
            formatDate(record.latestShipmentDate),
            String(record.lcNo || '-').trim(),
            String(record.importerName || '-').trim(),
            String(record.exporterName || '-').trim(),
            String(record.bankName || '-').trim(),
            String(record.port || '-').trim(),
            String(record.product || '-').trim(),
            `${Math.round(record.qty).toLocaleString('en-US')} Kg`,
            `${Math.round(record.received || 0).toLocaleString('en-US')} Kg`,
            `${Math.round(record.bal).toLocaleString('en-US')} Kg`,
            record.dollarRate ? '\n' : ' ',
            `${Math.round(record.val).toLocaleString('en-US')}`,
            record.exp > 0 ? `${Math.round(record.exp).toLocaleString('en-US')}` : '—'
        ]);

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${Math.round(totals.totalQty).toLocaleString('en-US')} Kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${Math.round(totals.totalReceived || 0).toLocaleString('en-US')} Kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${Math.round(totals.totalBal).toLocaleString('en-US')} Kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `$${Math.round(totals.totalBillValueUsd || 0).toLocaleString('en-US')}`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${Math.round(totals.totalVal).toLocaleString('en-US')}`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalExp > 0 ? `${Math.round(totals.totalExp).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } }
        ];

        autoTable(doc, {
            startY: yPos + 10,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            showFoot: 'lastPage',
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 1.2,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 20, halign: 'center', valign: 'middle' }, // Date
                1: { cellWidth: 20, halign: 'center', valign: 'middle' }, // L.S. Date
                2: { cellWidth: 24, halign: 'center', valign: 'middle', fontStyle: 'bold' }, // LC No
                3: { cellWidth: 20, overflow: "hidden", valign: 'middle' }, // Importer
                4: { cellWidth: 17, overflow: "hidden", valign: 'middle' }, // Exporter
                5: { cellWidth: 11, overflow: "hidden", valign: 'middle' }, // Bank
                6: { cellWidth: 20, halign: 'center', valign: 'middle' }, // Port
                7: { cellWidth: 24, halign: 'left', valign: 'middle' },   // Product
                8: { cellWidth: 23, halign: 'right', valign: 'middle' },  // Qty
                9: { cellWidth: 23, halign: 'right', valign: 'middle' },  // LC Receive
                10: { cellWidth: 23, halign: 'right', valign: 'middle' }, // LC Balance
                11: { cellWidth: 20, halign: 'right', valign: 'middle' }, // Bill Value ($)
                12: { cellWidth: 22, halign: 'right', valign: 'middle' }, // Total Value
                13: { cellWidth: 22, halign: 'right', valign: 'middle' }  // Expense
            },
            didDrawCell: (data) => {
                if (data.row.section === 'body' && data.column.index === 11) {
                    const rowIdx = data.row.index;
                    const record = reportData[rowIdx];
                    if (record) {
                        const cell = data.cell;
                        const usdText = `$${Math.round(record.billValueUsd || 0).toLocaleString('en-US')}`;
                        const rateText = record.dollarRate ? `(Tk ${parseFloat(record.dollarRate).toFixed(2)})` : '';

                        const x = cell.x + cell.width - cell.padding('right');
                        const originalFont = doc.getFont();

                        if (rateText) {
                            const y1 = cell.y + (cell.height / 2) - 0.7;
                            const y2 = cell.y + (cell.height / 2) + 2.8;

                            doc.setFont('helvetica', 'bold');
                            doc.setFontSize(9);
                            doc.setTextColor(0, 0, 0);
                            doc.text(usdText, x, y1, { align: 'right' });

                            doc.setFont('helvetica', 'normal');
                            doc.setFontSize(9);
                            doc.text(rateText, x, y2, { align: 'right' });
                        } else {
                            const y = cell.y + (cell.height / 2) + 1.0;
                            doc.setFont('helvetica', 'bold');
                            doc.setFontSize(9);
                            doc.setTextColor(0, 0, 0);
                            doc.text(usdText, x, y, { align: 'right' });
                        }
                        doc.setFont(originalFont.fontName, originalFont.fontStyle);
                    }
                }
            },
            margin: { left: margin, right: margin }
        });

        // Signatures at the end
        let finalY = doc.lastAutoTable.finalY + 15;
        if (finalY + 25 > pageHeight) {
            doc.addPage();
            finalY = 20;
        }

        const sigWidth = 45;
        const sigY = finalY + 15;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        // Left signature
        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.setFontSize(7.5);
        doc.setTextColor(0);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        // Right signature
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        openPdfDocument(doc, `LC_Management_Report${searchQuery ? '_' + searchQuery : ''}`);
    } catch (error) {
        console.error("LC Management Report PDF Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateLCBillReportPDF = (reportData, totals, searchQuery = '', filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Header info
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator line
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title Box
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 35, 29, 70, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("LC BILL REPORT", pageWidth / 2, 34, { align: 'center' });

        // Info row
        let yPos = 47;
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${currentDateStr}`, pageWidth - margin, yPos, { align: 'right' });

        // Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
        doc.text(`${start} to ${end}`, margin + 25, yPos);

        // Search Query
        if (searchQuery) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Search:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`"${searchQuery}"`, margin + 25, yPos);
        }

        // Importer
        if (filters.importerName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Importer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.importerName, margin + 25, yPos);
        }

        // Exporter
        if (filters.exporterName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Exporter:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.exporterName, margin + 25, yPos);
        }

        // Port
        if (filters.port) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 25, yPos);
        }

        // Product
        if (filters.productName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 25, yPos);
        }

        // Bank
        if (filters.bankName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Bank:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.bankName, margin + 25, yPos);
        }

        // Data Preparation - sorted in ascending chronological order by date
        const tableHeaders = [
            ['Date', 'LC No', 'Importer', 'Exporter', 'Bank', 'Product', 'Bank Bill', 'Margin Bill', 'C&F Bill', 'Insu. Bill', 'Other', 'Total Bill', 'Paid Bill', 'Remarks']
        ];

        const sortedReportData = [...reportData].sort((a, b) => new Date(a.date || a.openingDate || 0) - new Date(b.date || b.openingDate || 0));

        const tableRows = sortedReportData.map(record => [
            formatDate(record.date),
            String(record.lcNo || '-').trim(),
            String(record.importer || '-').trim(),
            String(record.exporter || '-').trim(),
            String(record.bank || '-').trim(),
            String(record.product || '-').trim(),
            record.bankCharges > 0 ? `${Math.round(record.bankCharges).toLocaleString('en-US')}` : '—',
            record.marginBill > 0 ? `${Math.round(record.marginBill).toLocaleString('en-US')}` : '—',
            record.cnfBill > 0 ? `${Math.round(record.cnfBill).toLocaleString('en-US')}` : '—',
            record.insuranceBill > 0 ? `${Math.round(record.insuranceBill).toLocaleString('en-US')}` : '—',
            record.other > 0 ? `${Math.round(record.other).toLocaleString('en-US')}` : '—',
            record.totalBill > 0 ? `${Math.round(record.totalBill).toLocaleString('en-US')}` : '—',
            record.paidBill > 0 ? `${Math.round(record.paidBill).toLocaleString('en-US')}` : '—',
            String(record.remarks || '-').trim()
        ]);

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalBankCharges > 0 ? `${Math.round(totals.totalBankCharges).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalMarginBill > 0 ? `${Math.round(totals.totalMarginBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalCnfBill > 0 ? `${Math.round(totals.totalCnfBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalInsuranceBill > 0 ? `${Math.round(totals.totalInsuranceBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalOther > 0 ? `${Math.round(totals.totalOther).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalBill > 0 ? `${Math.round(totals.totalBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalPaidBill > 0 ? `${Math.round(totals.totalPaidBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'center' } }
        ];

        autoTable(doc, {
            startY: yPos + 10,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            showFoot: 'lastPage',
            theme: 'grid',
            styles: {
                fontSize: 8.5,
                cellPadding: 1.0,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 9,
                cellPadding: { top: 2, bottom: 2, left: 0.3, right: 0.3 },
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1,
                overflow: 'visible'
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 8.5,
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 17, halign: 'center', valign: 'middle' }, // Date
                1: { cellWidth: 22, halign: 'center', valign: 'middle', fontStyle: 'bold' }, // LC No
                2: { cellWidth: 19, overflow: "hidden", valign: 'middle' }, // Importer
                3: { cellWidth: 15, overflow: "hidden", valign: 'middle' }, // Exporter
                4: { cellWidth: 12, overflow: "hidden", valign: 'middle' }, // Bank
                5: { cellWidth: 21, halign: 'left', valign: 'middle' },   // Product
                6: { cellWidth: 19, halign: 'right', valign: 'middle' },  // Bank Bill
                7: { cellWidth: 23, halign: 'right', valign: 'middle' },  // Margin Bill
                8: { cellWidth: 18, halign: 'right', valign: 'middle' },  // C&F Bill
                9: { cellWidth: 18, halign: 'right', valign: 'middle' },  // Insu. Bill
                10: { cellWidth: 16, halign: 'right', valign: 'middle' }, // Other
                11: { cellWidth: 23, halign: 'right', valign: 'middle', fontStyle: 'bold' }, // Total Bill
                12: { cellWidth: 23, halign: 'right', valign: 'middle', fontStyle: 'bold' }, // Paid Bill
                13: { cellWidth: 44, halign: 'left', valign: 'middle' }   // Remarks
            },
            margin: { left: margin, right: margin }
        });

        // Signatures at the end
        let finalY = doc.lastAutoTable.finalY + 15;
        if (finalY + 25 > pageHeight) {
            doc.addPage();
            finalY = 20;
        }

        const sigWidth = 45;
        const sigY = finalY + 15;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        // Left signature
        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.setFontSize(7.5);
        doc.setTextColor(0);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        // Right signature
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        openPdfDocument(doc, `LC_Bill_Report${searchQuery ? '_' + searchQuery : ''}`);
    } catch (error) {
        console.error("LC Bill Report PDF Error:", error);
        alert(`Failed to generate PDF: ${error.message}`);
    }
};

export const generateCostOfGoodsReportPDF = (records, filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("COST OF GOODS REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Row ---
        let yPos = 47;
        doc.setFontSize(10);

        // Left Side: Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, margin + 25, yPos);

        if (filters.lcNo) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 25, yPos);
        }

        if (filters.supplier) {
            const recordWithExporter = records.find(r => r.supplier === filters.supplier && r.exporter);
            const exporterName = recordWithExporter ? recordWithExporter.exporter : '';
            if (exporterName) {
                yPos += 5;
                doc.setFont('helvetica', 'bold');
                doc.text("Exporter:", margin, yPos);
                doc.setFont('helvetica', 'normal');
                doc.text(exporterName, margin + 25, yPos);
            }

            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Supplier:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.supplier, margin + 25, yPos);
        }

        // Right Side: Printed On
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'normal');
        doc.text(`Printed on: ${dateStr}`, pageWidth - margin, 47, { align: 'right' });

        // Prepare columns & rows
        const hasChina = records.some(r => r.country === 'CHINA');
        const tableHeaders = [
            ['SL', 'Date', 'LC No', 'Supplier', 'Invoice No', 'Truck No', 'Product', 'Brand', 'Quantity (kg)', hasChina ? 'Invoice Value (USD)' : 'Invoice Value (RS)', hasChina ? 'Total Bill (USD)' : 'Total Bill (RS)', 'Rate / KG (BDT)', 'C&F & Other (BDT) ', 'Net Costing/kg (BDT)']
        ];

        const totals = { quantity: 0, amount: 0, totalBill: 0 };

        const tableRows = records.map((record, idx) => {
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

            return [
                idx + 1,
                record.date ? formatDate(record.date) : '-',
                record.lcNo ? record.lcNo.slice(-5) : '-',
                record.supplier || '-',
                record.invoiceNo || '-',
                record.truckNo || '-',
                record.product || '-',
                record.brand || '-',
                qtyVal ? `${Math.round(qtyVal).toLocaleString('en-US')}` : '—',
                amountVal ? `${Math.round(amountVal).toLocaleString('en-US')}` : '—',
                billSum ? `${Math.round(billSum).toLocaleString('en-US')}` : '—',
                rateKgBdtVal ? `${Number(rateKgBdtVal).toFixed(2)}` : '—',
                cfExpVal ? `${Number(cfExpVal).toFixed(2)}` : '—',
                costingKgVal ? `${Number(costingKgVal).toFixed(2)}` : '—'
            ];
        });

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.quantity ? `${Math.round(totals.quantity).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.amount ? `${Math.round(totals.amount).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totals.totalBill ? `${Math.round(totals.totalBill).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '', colSpan: 3 }
        ];

        autoTable(doc, {
            startY: yPos + 10,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 1.5,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' }, // SL
                1: { cellWidth: 20, halign: 'center' }, // Date
                2: { cellWidth: 12, halign: 'center' }, // LC No
                3: { cellWidth: 33, overflow: 'hidden' }, // Supplier
                4: { cellWidth: 27 }, // Invoice No
                5: { cellWidth: 24 }, // Truck No
                6: { cellWidth: 27 }, // Product
                7: { cellWidth: 28 }, // Brand
                8: { cellWidth: 16, halign: 'right' }, // Quantity
                9: { cellWidth: 20, halign: 'right' }, // Invoice Value
                10: { cellWidth: 20, halign: 'right' }, // Net Bill
                11: { cellWidth: 15, halign: 'right' }, // Rate/KG BDT
                12: { cellWidth: 15, halign: 'right' }, // C&F & Other
                13: { cellWidth: 21, halign: 'right', fontStyle: 'bold' } // Costing/kg
            },
            margin: { left: margin, right: margin },
        });

        openPdfDocument(doc, `Cost_Of_Goods_Report`);
    } catch (error) {
        console.error("Error generating Cost of Goods report PDF:", error);
    }
};

export const generatePayToCustomerVoucherPDF = async (payment) => {
    try {
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;
        const contentWidth = pageWidth - (margin * 2);

        // --- Background Patterns (Organic Waves - Adjusted for Portrait) ---
        doc.setFillColor(255, 247, 237);
        doc.circle(0, 0, 35, 'F');
        doc.setFillColor(254, 215, 170);

        doc.setFillColor(255, 247, 237);
        doc.circle(pageWidth, pageHeight, 45, 'F');
        doc.setFillColor(254, 215, 170);
        doc.circle(0, pageHeight, 30, 'F');

        // Load and embed company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 22, 22);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 20, 20, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(18);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 10, margin + 13, { align: 'center' });
        }

        doc.setTextColor(20, 25, 35);
        doc.setFontSize(28);
        doc.setFont('helvetica', 'bold');
        doc.text("ANI ENTERPRISE", margin + 24, margin + 13);

        // Contact Info (Company) - Structured Multi-line
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 3, { align: 'right', lineHeightFactor: 1.15 });

        // --- Body Section ---
        let y = margin + 40;
        doc.setFontSize(12);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'bold');

        // Helper for dotted lines
        const drawDottedLine = (x1, y1, x2) => {
            doc.setDrawColor(200);
            doc.setLineWidth(0.1);
            doc.setLineDashPattern([0.5, 1], 0);
            doc.line(x1, y1, x2, y1);
            doc.setLineDashPattern([], 0);
        };

        const labelWidth = 40;
        const rightColStart = margin + 105;

        // Line 1: Date (Left) | Receipt No (Right)
        doc.text("Date", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(formatDate(payment.date), margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Receipt No :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.receiptNo || '000000', rightColStart + 28, y);
        drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);

        y += 12;
        // Line 2: Party Name (Left) | Contact (Right)
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Party Name", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);

        const partyNameText = payment.companyName || payment.customerName || 'N/A';
        const partyNameWidth = (rightColStart - 5) - (margin + labelWidth);
        const partyNameLines = doc.splitTextToSize(partyNameText, partyNameWidth);

        partyNameLines.forEach((line, index) => {
            doc.text(line, margin + labelWidth, y + (index * 5));
        });

        const partyNameLastY = y + ((partyNameLines.length - 1) * 5);
        drawDottedLine(margin + labelWidth, partyNameLastY + 1, rightColStart - 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Contact :", rightColStart, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.phone || '—', rightColStart + 28, y);
        drawDottedLine(rightColStart + 28, y + 1, pageWidth - margin);

        y += 12 + ((partyNameLines.length - 1) * 5);
        // Line 3: Address (Full Width)
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text("Address", margin, y);
        doc.text(":", margin + labelWidth - 5, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text(payment.address || '—', margin + labelWidth, y);
        drawDottedLine(margin + labelWidth, y + 1, pageWidth - margin);

        y += 14;
        // --- Payment Details Table ---
        const tableItems = payment.items || [payment];
        const tableBody = tableItems.map((item, idx) => [
            (idx + 1).toString(),
            item.method || '—',
            item.bankName || '—',
            item.branch || '—',
            item.accountNo || '—',
            'TK. ' + (parseFloat(item.amount) || 0).toLocaleString('en-IN')
        ]);

        autoTable(doc, {
            startY: y,
            head: [['#', 'Payment Method', 'Bank Name', 'Branch', 'Account No', 'Amount']],
            body: tableBody,
            theme: 'grid',
            styles: {
                fontSize: 9.5,
                cellPadding: 3,
                textColor: [0, 0, 0],
                lineColor: [226, 232, 240],
                lineWidth: 0.2,
            },
            headStyles: {
                fillColor: [249, 115, 22],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                fontSize: 9,
                halign: 'center',
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 10 },
                1: { halign: 'center' },
                2: { halign: 'center' },
                3: { halign: 'center' },
                4: { halign: 'center' },
                5: { halign: 'right', fontStyle: 'bold' },
            },
            margin: { left: margin, right: margin },
        });

        y = doc.lastAutoTable.finalY + 10;

        const totalAmount = tableItems.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0) || parseFloat(payment.amount) || 0;

        // Numeric Amount Box (Centered in Portrait)
        doc.setFillColor(241, 245, 249);
        doc.roundedRect(margin + 25, y - 4, contentWidth - 50, 15, 5, 5, 'F');
        doc.setFontSize(16);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'bold');
        doc.text("TK.   " + totalAmount.toLocaleString('en-IN'), pageWidth / 2, y + 1.5, { align: 'center' });
        const amountWords = numberToWords(totalAmount);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text("Amount :  " + amountWords, pageWidth / 2, y + 7.5, { align: 'center' });

        // --- Bottom Section ---
        y += 25;

        // Financial Summary (Left)
        doc.setFontSize(10.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);

        const prevBal = payment.previousBalance || 0;
        const dueBal = payment.balanceDue || 0;

        doc.text("Amount of Balance", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.text(prevBal.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        y += 10;
        doc.text("Payment Amount", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);
        doc.text(totalAmount.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        y += 10;
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text("Balance Due", margin, y);
        doc.text(":", margin + labelWidth, y);
        doc.text("TK.", margin + labelWidth + 3, y);
        doc.text(dueBal.toLocaleString('en-IN'), margin + labelWidth + 12, y);
        drawDottedLine(margin + labelWidth + 12, y + 1, margin + 75);

        // Payment Method Checkboxes (Middle-Right) - Compact Layout
        const allUsedMethods = (payment.items || [payment]).map(item => item.method);
        const methodYStart = y - 20;
        const methodX = margin + 90;
        const col2X = methodX + 45;

        // Row layout: [method, x, y]
        const methodLayout = [
            ['Cash', methodX, methodYStart],
            ['Bank Deposit', methodX, methodYStart + 7],
            ['Online Banking', col2X, methodYStart + 7],
            ['Mobile Banking', methodX, methodYStart + 14],
            ['Cheque', methodX, methodYStart + 21],
        ];

        methodLayout.forEach(([m, mx, my]) => {
            doc.setDrawColor(200);
            doc.setLineWidth(0.2);
            doc.circle(mx, my - 1, 1.8, 'S');
            if (allUsedMethods.includes(m)) {
                doc.setFillColor(249, 115, 22);
                doc.circle(mx, my - 1, 1.0, 'FD');
            }
            doc.setFontSize(10);
            doc.setTextColor(0, 0, 0);
            doc.text(m, mx + 6, my);
        });

        // Signature (Bottom Right)
        doc.setDrawColor(180);
        doc.setLineWidth(0.5);
        doc.line(pageWidth - margin - 60, pageHeight - margin - 20, pageWidth - margin, pageHeight - margin - 20);
        doc.setFontSize(11);
        doc.setTextColor(0, 0, 0);
        doc.setFont('helvetica', 'normal');
        doc.text("Authorized Signature", pageWidth - margin - 30, pageHeight - margin - 14, { align: 'center' });

        const vNo = payment?.voucherNo || payment?.receiptNo || 'Voucher';
        const cName = payment?.customerName || '';
        openPdfDocument(doc, `Pay_To_Customer_Voucher_${vNo}${cName ? '_' + cName : ''}`);
    } catch (error) {
        console.error("Pay To Customer Voucher PDF Error:", error);
        alert(`Failed to generate Pay To Customer Voucher PDF: ${error.message}`);
    }
};

export const generatePayToCustomerReportPDF = async (payments, filters, dateStr) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // Header
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: Clean orange fill
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const isSingleCustomerType = filters?.customerType && filters.customerType !== 'All Customer';
        const reportTitle = isSingleCustomerType
            ? `${filters.customerType.toUpperCase()} PAYOUT REPORT`
            : "PAY TO CUSTOMER REPORT";
        const titleBadgeWidth = isSingleCustomerType ? 105 : 90;
        doc.roundedRect((pageWidth / 2) - (titleBadgeWidth / 2), y, titleBadgeWidth, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(reportTitle, pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill
        const dateRange = `${formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate)} — ${formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.customer) filterParts.push(`Customer: ${filters.customer}`);
        if (filters?.method) filterParts.push(`Method: ${filters.method}`);
        if (filters?.bankName) filterParts.push(`Bank: ${filters.bankName}`);
        if (isSingleCustomerType) filterParts.push(`Type: ${filters.customerType}`);
        const filterText = filterParts.join('   |   ');

        // Center: Date / Filter Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2 - 80);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Left Side: Total Records Pill
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        const recText = `Total Records: ${payments.length || 0}`;
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        const recTW = doc.getTextWidth(recText);
        doc.roundedRect(margin, y, recTW + 8, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(recText, margin + 4, y + 4.2);

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        let yPos = y + 8;

        let grandTotal = 0;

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

        const buildSectionRows = (sectionPayments, startSl = 1) => {
            const sectionRows = [];
            let sectionTotal = 0;

            const sortedSection = [...sectionPayments].sort((a, b) => {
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

            // Group payments by (date + customer)
            const grouped = [];
            const groupMap = new Map();

            sortedSection.forEach((p, idx) => {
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

            let slCount = startSl;
            grouped.forEach((group) => {
                const rowSpan = group.payments.length;
                const sl = slCount++;
                const dateFormatted = formatDate(group.date);

                group.payments.forEach((p, pIdx) => {
                    const amount = parseFloat(p.amount) || 0;
                    sectionTotal += amount;
                    const remark = (p.reference || p.remarks || p.note || '').trim();

                    const isFirstRow = pIdx === 0;
                    const row = [];

                    if (isFirstRow) {
                        row.push({
                            content: sl.toString(),
                            rowSpan: rowSpan,
                            styles: { halign: 'center', valign: 'middle' }
                        });
                        row.push({
                            content: dateFormatted,
                            rowSpan: rowSpan,
                            styles: { valign: 'middle' }
                        });
                        row.push({
                            content: group.partyName,
                            rowSpan: rowSpan,
                            styles: { valign: 'middle', fontStyle: 'bold' }
                        });
                    }

                    row.push(p.place || p.customerAddress || '-');
                    row.push(p.method || '-');
                    row.push(p.method === 'Cash' ? (p.receiveBy || p.paidBy || '-') : (p.bankName || '-'));
                    row.push((p.branch || '').trim() || '-');
                    row.push(p.accountNo || '-');
                    row.push(`${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                    row.push(remark || '-');

                    sectionRows.push(row);
                });
            });

            return {
                rows: sectionRows,
                total: sectionTotal,
                nextSl: slCount
            };
        };

        const tableColumnStyles = {
            0: { cellWidth: 8, halign: 'center' },   // SL
            1: { cellWidth: 20 },                     // Date
            2: { cellWidth: 48, overflow: 'hidden' }, // Party Name
            3: { cellWidth: 28, overflow: 'hidden' }, // Location
            4: { cellWidth: 25 },                     // Method
            5: { cellWidth: 35, overflow: 'hidden' }, // Bank/Paid By
            6: { cellWidth: 20, halign: 'left', overflow: 'hidden' }, // Branch
            7: { cellWidth: 28 },                     // Account No
            8: { cellWidth: 27, halign: 'right' },    // Amount
            9: { cellWidth: 40, overflow: 'linebreak' } // Remark
        };

        const tableStyles = {
            fontSize: 9,
            cellPadding: 1.4,
            lineColor: [0, 0, 0],
            lineWidth: 0.1,
            textColor: [0, 0, 0],
            valign: 'middle'
        };

        const headStyles = {
            fillColor: [245, 245, 245],
            fontStyle: 'bold',
            halign: 'center',
            fontSize: 9
        };

        let currentY = yPos + 2;

        if (isSingleCustomerType) {
            const singleData = buildSectionRows(payments, 1);
            grandTotal = singleData.total;

            const footerRow = [
                { content: `TOTAL (${filters.customerType.toUpperCase()})`, colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } }
            ];

            autoTable(doc, {
                startY: currentY,
                head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Paid By', 'Branch', 'Account No', 'Amount', 'Remark']],
                body: singleData.rows,
                foot: [footerRow],
                showFoot: 'lastPage',
                theme: 'grid',
                styles: tableStyles,
                headStyles: headStyles,
                footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                columnStyles: tableColumnStyles,
                margin: { left: margin, right: margin }
            });
        } else {
            const generalList = payments.filter(p => !p.customerType || p.customerType === 'General Customer');
            const partyList = payments.filter(p => p.customerType === 'Party Customer');

            // --- Table 1: General Customer Payouts ---
            if (generalList.length > 0) {
                const genData = buildSectionRows(generalList, 1);
                grandTotal += genData.total;

                // Centered Section Tag for General Customer Table
                const genTagText = `GENERAL CUSTOMER PAYOUTS (${generalList.length} ${generalList.length === 1 ? 'Record' : 'Records'})`;
                doc.setFontSize(8.5);
                doc.setFont('helvetica', 'bold');
                const genTagW = doc.getTextWidth(genTagText) + 14;
                const genTagX = (pageWidth / 2) - (genTagW / 2);

                doc.setFillColor(241, 245, 249);
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.3);
                doc.roundedRect(genTagX, currentY, genTagW, 5.8, 1.5, 1.5, 'FD');

                doc.setTextColor(30, 41, 59);
                doc.text(genTagText, pageWidth / 2, currentY + 4.1, { align: 'center' });

                const genFoot = [
                    { content: 'SUBTOTAL (GENERAL CUSTOMER)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: `${genData.total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { fillColor: [240, 240, 240] } }
                ];

                autoTable(doc, {
                    startY: currentY + 7.5,
                    head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Paid By', 'Branch', 'Account No', 'Amount', 'Remark']],
                    body: genData.rows,
                    foot: [genFoot],
                    showFoot: 'lastPage',
                    theme: 'grid',
                    styles: tableStyles,
                    headStyles: headStyles,
                    footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                    columnStyles: tableColumnStyles,
                    margin: { left: margin, right: margin }
                });

                currentY = doc.lastAutoTable.finalY + 4;
            }

            // --- Table 2: Party Customer Payouts ---
            if (partyList.length > 0) {
                if (currentY + 30 > pageHeight - margin) {
                    doc.addPage();
                    currentY = margin + 12;
                }

                const partyStartSl = generalList.length + 1;
                const partyData = buildSectionRows(partyList, partyStartSl);
                grandTotal += partyData.total;

                // Centered Section Tag for Party Customer Table
                const partyTagText = `PARTY CUSTOMER PAYOUTS (${partyList.length} ${partyList.length === 1 ? 'Record' : 'Records'})`;
                doc.setFontSize(8.5);
                doc.setFont('helvetica', 'bold');
                const partyTagW = doc.getTextWidth(partyTagText) + 14;
                const partyTagX = (pageWidth / 2) - (partyTagW / 2);

                doc.setFillColor(241, 245, 249);
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.3);
                doc.roundedRect(partyTagX, currentY, partyTagW, 5.8, 1.5, 1.5, 'FD');

                doc.setTextColor(30, 41, 59);
                doc.text(partyTagText, pageWidth / 2, currentY + 4.1, { align: 'center' });

                const partyFoot = [
                    { content: 'SUBTOTAL (PARTY CUSTOMER)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: `${partyData.total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                    { content: '', styles: { fillColor: [240, 240, 240] } }
                ];

                autoTable(doc, {
                    startY: currentY + 7.5,
                    head: [['SL', 'Date', 'Party Name', 'Location', 'Method', 'Bank/Paid By', 'Branch', 'Account No', 'Amount', 'Remark']],
                    body: partyData.rows,
                    foot: [partyFoot],
                    showFoot: 'lastPage',
                    theme: 'grid',
                    styles: tableStyles,
                    headStyles: headStyles,
                    footStyles: { fillColor: [240, 240, 240], fontStyle: 'bold', fontSize: 9 },
                    columnStyles: tableColumnStyles,
                    margin: { left: margin, right: margin }
                });

                currentY = doc.lastAutoTable.finalY + 3;
            }

            // --- Grand Total Summary Table ---
            if (currentY + 16 > pageHeight - margin) {
                doc.addPage();
                currentY = margin + 12;
            }

            autoTable(doc, {
                startY: currentY,
                body: [[
                    { content: 'GRAND TOTAL (ALL CUSTOMERS)', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230], fontSize: 9.5 } },
                    { content: `${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [230, 230, 230], fontSize: 9.5 } },
                    { content: '', styles: { fillColor: [230, 230, 230], fontStyle: 'bold' } }
                ]],
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.8,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0]
                },
                columnStyles: tableColumnStyles,
                margin: { left: margin, right: margin }
            });
        }

        // --- Signatures ---
        let finalY = doc.lastAutoTable.finalY + 12;
        if (finalY + 8 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 16;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setDrawColor(0);
        doc.setLineWidth(0.3);
        doc.setLineDashPattern([], 0);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);

        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `Pay_To_Customer_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (error) {
        console.error("Pay To Customer Report PDF Error:", error);
        alert(`Failed to generate Pay To Customer Report PDF: ${error.message}`);
    }
};

export const generateIPManagementReportPDF = (reportData, totals, searchQuery = '', filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Header info
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator line
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title Box
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("IP MANAGEMENT REPORT", pageWidth / 2, 34, { align: 'center' });

        // Info row
        let yPos = 44;
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        const currentDateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.text(`Printed on: ${currentDateStr}`, pageWidth - margin, yPos, { align: 'right' });

        // Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        const start = filters.startDate ? formatDate(filters.startDate) : 'Start';
        const end = filters.endDate ? formatDate(filters.endDate) : 'Present';
        doc.text(`${start} to ${end}`, margin + 25, yPos);

        if (searchQuery) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Search:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`"${searchQuery}"`, margin + 25, yPos);
        }

        if (filters.importer) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Importer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.importer, margin + 25, yPos);
        }

        if (filters.port) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Port:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.port, margin + 25, yPos);
        }

        if (filters.productName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Product:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.productName, margin + 25, yPos);
        }

        const statusList = Array.isArray(filters?.status)
            ? filters.status
            : (filters?.status ? [filters.status] : []);
        if (statusList.length > 0 && !statusList.includes('all')) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Status:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            const statusLabel = (statusList.length === 1 && statusList[0] === 'except_expired')
                ? 'All (Except Expired)'
                : statusList.join(', ');
            doc.text(statusLabel, margin + 25, yPos);
        }

        const tableHeaders = [
            ['SL', 'Date', 'Close Date', 'IP Number', 'Ref No', 'Importer', 'Port', 'Product Name', 'Quantity', 'LC Rem', 'IP Balance', 'Total LC', 'Status']
        ];

        const tableRows = reportData.map((record, index) => [
            index + 1,
            formatDate(record.openingDate),
            formatDate(record.closeDate),
            String(record.ipNumber || '-').trim(),
            String(record.referenceNo || '-').trim(),
            String(record.ipParty || '-').trim(),
            String(record.port || '-').trim(),
            String(record.productName || '-').trim(),
            `${(parseFloat(record.quantity) || 0).toLocaleString('en-IN')} kg`,
            `${(parseFloat(record.remainingQuantity) || 0).toLocaleString('en-IN')} kg`,
            `${(parseFloat(record.ipBalance) || 0).toLocaleString('en-IN')} kg`,
            String(record.totalLcCount || 0),
            String(record.computedStatus || record.status || 'Active')
        ]);

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${(totals.totalQuantity || 0).toLocaleString('en-IN')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${(totals.totalRemainingQuantity || 0).toLocaleString('en-IN')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${(totals.totalIpBalance || 0).toLocaleString('en-IN')} kg`, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: `${totals.totalLcCount || 0}`, styles: { halign: 'center', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'center' } }
        ];

        autoTable(doc, {
            startY: yPos + 8,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            showFoot: 'lastPage',
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 1.5,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 8 }, // SL
                1: { halign: 'center', cellWidth: 22 }, // Date
                2: { halign: 'center', cellWidth: 22 }, // Close Date
                3: { halign: 'left', cellWidth: 28 },   // IP Number
                4: { halign: 'left', cellWidth: 16 },   // Ref No
                5: { halign: 'left', cellWidth: 33, overflow: 'hidden' },   // Importer
                6: { halign: 'center', cellWidth: 22 }, // Port
                7: { halign: 'left', cellWidth: 28, overflow: 'hidden' },   // Product Name
                8: { halign: 'right', cellWidth: 26 },  // Quantity
                9: { halign: 'right', cellWidth: 26 },  // LC Rem
                10: { halign: 'right', cellWidth: 30 },  // IP Balance
                11: { halign: 'center', cellWidth: 10 },// Total LC
                12: { halign: 'center', cellWidth: 17 } // Status
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1
            },
            margin: { left: margin, right: margin }
        });

        let finalY = doc.lastAutoTable.finalY + 25;
        if (finalY + 20 > pageHeight) {
            doc.addPage();
            finalY = 25;
        }

        const sigWidth = 45;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.line(margin, finalY, margin + sigWidth, finalY);
        doc.text("PREPARED BY", margin + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, finalY, margin + sigWidth + sigGap + sigWidth, finalY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, finalY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, finalY, pageWidth - margin, finalY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, finalY + 5, { align: 'center' });

        openPdfDocument(doc, `IP_Management_Report${searchQuery ? '_' + searchQuery : ''}`);
    } catch (err) {
        console.error("Error generating IP Management Report PDF:", err);
        alert(`Failed to generate IP Management Report PDF: ${err.message}`);
    }
};

export const generateProfitLossPDF = async (params) => {
    try {
        const {
            profitLossData,
            selectedLc,
            selectedLcExpenses = [],
            selectedLcCostOfGoods = [],
            selectedLcStocks = [],
            selectedLcSales = [],
            selectedLcDamages = [],
            productSummary = [],
            totalLcExpensesAmount = 0,
            totalLcCostOfGoodsAmount = 0,
            totalLcCostOfGoodsQty = 0,
            totalLcReceiveAmount = 0,
            totalLcSalesAmount = 0,
            totalLcSalesQty = 0,
            selectedLcReturns = [],
            totalLcReturnsAmount = 0,
            totalLcReturnsQty = 0,
            filterType,
            selectedMonth,
            selectedYear,
            startDate,
            endDate,
            saleTypeFilter,
            selectedProduct,
            selectedLcNo,
            pieData,
            adjustedLcValues,
            conclusionData
        } = params;

        const doc = new jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        await preloadBengaliFont().catch(() => { });
        const isBengaliLoaded = ensureBengaliFont(doc);
        const tkSym = isBengaliLoaded ? '৳' : 'Tk';

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // --- Invoice Header Title Badge ---
        let badgeY = y + 3;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 45, badgeY, 90, 8, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("PROFIT & LOSS STATEMENT", pageWidth / 2, badgeY + 5.5, { align: 'center' });

        let currentY = badgeY + 11;

        // LC No Badge Box (if LC is selected)
        if (selectedLcNo && selectedLcNo !== 'All') {
            currentY += 5;
            const lcText = `LC No: ${selectedLcNo}`;
            doc.setFontSize(9.5);
            doc.setFont('helvetica', 'bold');
            const lcWidth = doc.getTextWidth(lcText) + 14;

            doc.setFillColor(241, 245, 249);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.3);
            doc.roundedRect((pageWidth / 2) - (lcWidth / 2), currentY - 5, lcWidth, 7, 2, 2, 'FD');

            doc.setTextColor(30, 41, 59);
            doc.text(lcText, pageWidth / 2, currentY - 0.3, { align: 'center' });
            currentY += 10;
        } else {
            currentY += 8;
        }

        // SECTION 1: 2x2 Summary Cards (Left) + Donut Infographic Chart (Right)
        const sec1StartY = currentY;
        const colWidth = (pageWidth - margin * 2 - 6) / 2; // ~90mm per column

        // Left Column: 2x2 Grid Cards
        const cardWidth = (colWidth - 4) / 2;
        const cardHeight = 19;

        const summary = profitLossData?.summary || { totalRevenue: 0, totalCost: 0, totalProfit: 0, margin: 0 };

        const cardData = [
            { label: 'TOTAL REVENUE', value: `Tk ${Math.round(summary.totalRevenue || 0).toLocaleString('en-IN')}`, color: [2, 132, 199], sub: selectedLc ? 'Sales + Stock' : 'All LCs' },
            { label: 'COST OF GOODS (COGS)', value: `Tk ${Math.round(summary.totalCost || 0).toLocaleString('en-IN')}`, color: [217, 119, 6], sub: 'Product cost' },
            { label: 'NET PROFIT / LOSS', value: `Tk ${Math.round(summary.totalProfit || 0).toLocaleString('en-IN')}`, color: (summary.totalProfit || 0) >= 0 ? [16, 185, 129] : [225, 29, 72], sub: 'Net before overheads' },
            { label: 'NET MARGIN', value: `${(summary.margin || 0).toFixed(2)} %`, color: [99, 102, 241], sub: 'Revenue retained' }
        ];

        cardData.forEach((card, i) => {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const cx = margin + col * (cardWidth + 4);
            const cy = sec1StartY + row * (cardHeight + 4);

            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, cy, cardWidth, cardHeight, 2, 2, 'FD');

            doc.setFillColor(card.color[0], card.color[1], card.color[2]);
            doc.rect(cx, cy, cardWidth, 1.5, 'F');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.5);
            doc.setTextColor(100, 116, 139);
            doc.text(card.label, cx + 3, cy + 5.5);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(15, 23, 42);
            doc.text(card.value, cx + 3, cy + 11.5);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6);
            doc.setTextColor(148, 163, 184);
            doc.text(card.sub, cx + 3, cy + 16);
        });

        // Right Column: Donut Infographic Chart
        const rightStartX = margin + colWidth + 6;
        const chartCenterX = rightStartX + colWidth / 2;
        const chartCenterY = sec1StartY + 21;
        const outerR = 18;
        const innerR = 10;
        const plateR = 20;

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.5);
        doc.circle(chartCenterX, chartCenterY, plateR, 'FD');

        const items = pieData?.items || [];
        const pieTotal = pieData?.total || 0;

        if (items.length > 0) {
            // Collision solver for callouts
            const callouts = (() => {
                const raw = items.map((item, idx) => {
                    const midA = (item.startAngle + item.endAngle) / 2;
                    const isRight = Math.cos(midA) >= 0;
                    const dotR = (innerR + outerR) / 2;
                    const dotX = chartCenterX + dotR * Math.cos(midA);
                    const dotY = chartCenterY + dotR * Math.sin(midA);
                    const rgb = item.color && item.color.startsWith('#')
                        ? [parseInt(item.color.slice(1, 3), 16), parseInt(item.color.slice(3, 5), 16), parseInt(item.color.slice(5, 7), 16)]
                        : [2, 132, 199];

                    return {
                        ...item,
                        idx,
                        midA,
                        isRight,
                        dotX,
                        dotY,
                        naturalY: dotY,
                        adjustedY: dotY,
                        rgb
                    };
                });

                const solveSide = (sideItems) => {
                    if (sideItems.length <= 1) return sideItems;
                    const sorted = [...sideItems].sort((a, b) => a.naturalY - b.naturalY);
                    const minGap = 10;

                    for (let i = 1; i < sorted.length; i++) {
                        if (sorted[i].adjustedY - sorted[i - 1].adjustedY < minGap) {
                            sorted[i].adjustedY = sorted[i - 1].adjustedY + minGap;
                        }
                    }

                    const avgNat = sorted.reduce((sum, i) => sum + i.naturalY, 0) / sorted.length;
                    const avgAdj = sorted.reduce((sum, i) => sum + i.adjustedY, 0) / sorted.length;
                    const shift = avgNat - avgAdj;

                    return sorted.map(item => ({
                        ...item,
                        adjustedY: Math.max(sec1StartY + 4, Math.min(sec1StartY + 38, item.adjustedY + shift))
                    }));
                };

                const left = solveSide(raw.filter(c => !c.isRight));
                const right = solveSide(raw.filter(c => c.isRight));

                return [...left, ...right];
            })();

            // Draw Smooth Donut Ring Slices
            items.forEach((item) => {
                const startA = item.startAngle;
                const endA = item.endAngle;
                const rgb = item.color && item.color.startsWith('#')
                    ? [parseInt(item.color.slice(1, 3), 16), parseInt(item.color.slice(3, 5), 16), parseInt(item.color.slice(5, 7), 16)]
                    : [2, 132, 199];

                doc.setFillColor(rgb[0], rgb[1], rgb[2]);
                doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
                doc.setLineWidth(0.3);

                const step = Math.PI / 36;
                for (let a = startA; a < endA - 0.001; a += step) {
                    const nextA = Math.min(a + step, endA);
                    const r1 = innerR;
                    const r2 = outerR;
                    const p1OutX = chartCenterX + r2 * Math.cos(a);
                    const p1OutY = chartCenterY + r2 * Math.sin(a);
                    const p2OutX = chartCenterX + r2 * Math.cos(nextA);
                    const p2OutY = chartCenterY + r2 * Math.sin(nextA);
                    const p1InX = chartCenterX + r1 * Math.cos(nextA);
                    const p1InY = chartCenterY + r1 * Math.sin(nextA);
                    const p2InX = chartCenterX + r1 * Math.cos(a);
                    const p2InY = chartCenterY + r1 * Math.sin(a);

                    doc.triangle(p1OutX, p1OutY, p2OutX, p2OutY, p1InX, p1InY, 'FD');
                    doc.triangle(p1OutX, p1OutY, p1InX, p1InY, p2InX, p2InY, 'FD');
                }
            });

            // Draw Callouts with Zero Text Overlap & Increased Font Sizes
            callouts.forEach((item) => {
                const isRight = item.isRight;
                const elbowX = isRight ? item.dotX + 6 : item.dotX - 6;
                const elbowY = item.adjustedY;
                const targetX = isRight ? rightStartX + colWidth - 2 : rightStartX + 2;

                doc.setDrawColor(51, 65, 85);
                doc.setLineWidth(0.3);
                doc.line(item.dotX, item.dotY, elbowX, elbowY);
                doc.line(elbowX, elbowY, targetX, elbowY);

                doc.setFillColor(30, 41, 59);
                doc.circle(item.dotX, item.dotY, 0.8, 'F');

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(item.rgb[0], item.rgb[1], item.rgb[2]);
                doc.text(item.label, targetX, elbowY - 1.2, { align: isRight ? 'right' : 'left' });

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8);
                doc.setTextColor(30, 41, 59);
                doc.text(`Tk ${Math.round(item.value).toLocaleString('en-IN')} (${item.pct.toFixed(1)}%)`, targetX, elbowY + 2.8, { align: isRight ? 'right' : 'left' });
            });
        }

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.4);
        doc.circle(chartCenterX, chartCenterY, innerR - 0.5, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.text('TOTAL VALUE', chartCenterX, chartCenterY - 1.8, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(15, 23, 42);
        doc.text(`Tk ${Math.round(pieTotal).toLocaleString('en-IN')}`, chartCenterX, chartCenterY + 2.5, { align: 'center' });

        currentY = sec1StartY + cardHeight * 2 + 14;

        const renderTableTag = (title, colorRgb) => {
            if (currentY + 18 > pageHeight - margin) {
                doc.addPage();
                currentY = margin + 8;
            }
            doc.setFillColor(colorRgb[0], colorRgb[1], colorRgb[2]);
            doc.roundedRect(margin, currentY - 3.5, 3, 5, 1, 1, 'F');

            doc.setFontSize(11);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(30, 41, 59);
            doc.text(title, margin + 5, currentY);
            currentY += 5;
        };

        // SECTION 2: LC Details
        if (selectedLc) {
            renderTableTag("LC DETAILS OVERVIEW", [85, 105, 125]);
            const lcValUsd = parseFloat(selectedLc.totalDollar || selectedLc.lcValueUsd || selectedLc.lcValue || selectedLc.amountUsd || 0);
            const exRateBdt = parseFloat(selectedLc.dollarRate || selectedLc.dollarRateBdt || selectedLc.exchangeRate || 0);
            const totalLcValBdt = (lcValUsd * exRateBdt) || parseFloat(selectedLc.totalAmount || selectedLc.totalLcValueBdt || 0);
            const bankStr = (typeof selectedLc.bankName === 'object' ? (selectedLc.bankName?.bankName || selectedLc.bankName?.name || selectedLc.bankName?.shortName) : selectedLc.bankName) || selectedLc.issuingBank || '-';

            const adjValues = adjustedLcValues || (typeof getAdjustedLcValues === 'function' ? getAdjustedLcValues(selectedLc, selectedLcStocks, selectedLcSales) : null);
            const billValueUsd = parseFloat(adjValues?.billValueUsd || 0);
            const billExRateBdt = parseFloat(adjValues?.dollarRate || selectedLc.dollarRate || 0);
            const billTotalBdt = parseFloat(adjValues?.adjustedTotalAmount || (billValueUsd > 0 && billExRateBdt > 0 ? billValueUsd * billExRateBdt : 0));
            const formattedBillTotal = billTotalBdt % 1 === 0 ? Math.round(billTotalBdt).toLocaleString('en-IN') : billTotalBdt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['LC Details Overview', 'Values']],
                body: [
                    ['LC Number', selectedLc.lcNo || '-'],
                    ['Importer Name', selectedLc.importerName || '-'],
                    ['Exporter Name', selectedLc.exporterName || '-'],
                    ['Issuing Bank', bankStr],
                    ['LC Value (USD)', `$ ${lcValUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                    ['Exchange Rate (BDT)', `Tk ${exRateBdt.toFixed(2)}`],
                    ['Total LC Value (BDT)', `Tk ${Math.round(totalLcValBdt).toLocaleString('en-IN')}`],
                    ['LC Bill Value ($)', `$ ${billValueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                    ['Exchange Rate of Bill Value', `Tk ${billExRateBdt.toFixed(2)}`],
                    ['Bill Total (BDT)', `Tk ${formattedBillTotal}`],
                    ['Status', selectedLc.status || 'Opened']
                ],
                theme: 'grid',
                headStyles: { fillColor: [85, 105, 125], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 3: LC Expenses
        if (selectedLcExpenses.length > 0) {
            renderTableTag("LC EXPENSES", [244, 63, 94]);
            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Expense Head', 'Agent / Particulars', 'Amount (BDT)']],
                body: [
                    ...selectedLcExpenses.map(exp => [
                        exp.expenseHead || '-',
                        exp.cnfAgent || exp.bankName || exp.name || '-',
                        `Tk ${Math.round(exp.amount || 0).toLocaleString('en-IN')}`
                    ]),
                    [{ content: 'Total LC Expenses', colSpan: 2, styles: { fontStyle: 'bold', halign: 'right' } }, { content: `Tk ${Math.round(totalLcExpensesAmount).toLocaleString('en-IN')}`, styles: { fontStyle: 'bold' } }]
                ],
                theme: 'grid',
                headStyles: { fillColor: [244, 63, 94], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 4: Product Details (Product Stock & Arrivals / Summary)
        if (productSummary.length > 0) {
            renderTableTag("PRODUCT STOCK & ARRIVALS SUMMARY", [99, 102, 241]);

            const totalStockQty = productSummary.reduce((sum, p) => sum + Math.max(0, Math.round((p.inhouseQty || 0) - (p.saleQty || 0) - (p.damageQty || 0))), 0);

            const concForStock = conclusionData || (calculateLcConclusion ? calculateLcConclusion({
                selectedLc,
                adjustedLcValues,
                selectedLcCostOfGoods,
                totalLcCostOfGoodsQty,
                totalLcCostOfGoodsAmount,
                selectedLcExpenses,
                totalLcExpensesAmount,
                selectedLcStocks,
                selectedLcSales,
                selectedLcDamages,
                totalLcSalesAmount,
                totalLcSalesQty,
                productSummary,
                profitLossData
            }) : null);

            const getPdfProdAvgCost = (prodName, p) => {
                const clean = (val) => String(val || '').trim().toLowerCase();
                const targetClean = clean(prodName);
                if (selectedLcCostOfGoods && selectedLcCostOfGoods.length > 0) {
                    const matchingCog = selectedLcCostOfGoods.filter(rec => clean(rec.product) === targetClean);
                    if (matchingCog.length > 0) {
                        let totalQty = 0;
                        let totalBill = 0;
                        matchingCog.forEach(rec => {
                            const costingKg = typeof getRecCostingKg === 'function' ? getRecCostingKg(rec) : (parseFloat(rec.costingKg) || 0);
                            const q = parseFloat(rec.quantity) || 0;
                            totalQty += q;
                            totalBill += Math.round(costingKg * q);
                        });
                        if (totalQty > 0 && totalBill > 0) return totalBill / totalQty;
                    }
                }
                if (p) {
                    if (p.inhouseQty > 0 && p.inhousePrice > 0) return p.inhousePrice / p.inhouseQty;
                    if (p.purchaseQty > 0 && p.purchasePrice > 0) return p.purchasePrice / p.purchaseQty;
                }
                return concForStock?.totalRatePerKgBdt || 0;
            };

            let calcTotalStockValue = 0;
            const tableRows = productSummary.map(p => {
                const currentStockQty = Math.max(0, Math.round((p.inhouseQty || 0) - (p.saleQty || 0) - (p.damageQty || 0)));
                let stockVal = 0;
                if (currentStockQty > 0) {
                    const avgCost = getPdfProdAvgCost(p.productName, p);
                    stockVal = Math.round(currentStockQty * avgCost);
                }
                calcTotalStockValue += stockVal;

                return [
                    p.productName || '-',
                    `${Math.round(p.purchaseQty || 0).toLocaleString()} ${p.unit || 'KG'}`,
                    `${Math.round(p.inhouseQty || 0).toLocaleString()} ${p.unit || 'KG'}`,
                    `${Math.round(p.shortQty || 0).toLocaleString()} ${p.unit || 'KG'}`,
                    `${Math.round(p.damageQty || 0).toLocaleString()} ${p.unit || 'KG'}`,
                    `${Math.round(p.saleQty || 0).toLocaleString()} ${p.unit || 'KG'}`,
                    `${currentStockQty.toLocaleString()} ${p.unit || 'KG'}`,
                    `${tkSym} ${stockVal.toLocaleString('en-IN')}`
                ];
            });

            const finalTotalStockValue = (concForStock && concForStock.unsoldStockPriceAppx > 0)
                ? concForStock.unsoldStockPriceAppx
                : ((profitLossData?.summary?.currentStockValue && productSummary.length === 1)
                    ? Math.round(profitLossData.summary.currentStockValue)
                    : calcTotalStockValue);

            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Product Name', 'Purchase Qty', 'In-house Qty', 'Short Qty', 'Damage Qty', 'Sold Qty', 'Current Stock Qty', 'Stock Value (BDT)']],
                body: [
                    ...tableRows,
                    [
                        { content: 'Total Current Stock', colSpan: 6, styles: { fontStyle: 'bold', halign: 'right' } },
                        { content: `${totalStockQty.toLocaleString()} KG`, styles: { fontStyle: 'bold', halign: 'right' } },
                        { content: `${tkSym} ${finalTotalStockValue.toLocaleString('en-IN')}`, styles: { fontStyle: 'bold', halign: 'right' } }
                    ]
                ],
                theme: 'grid',
                styles: { font: isBengaliLoaded ? 'NotoSansBengali' : 'helvetica', fontSize: 9, textColor: [30, 41, 59] },
                headStyles: { fillColor: [99, 102, 241], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: {
                    0: { cellWidth: 32 },
                    1: { cellWidth: 22, halign: 'right' },
                    2: { cellWidth: 22, halign: 'right' },
                    3: { cellWidth: 18, halign: 'right' },
                    4: { cellWidth: 18, halign: 'right' },
                    5: { cellWidth: 22, halign: 'right' },
                    6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
                    7: { cellWidth: 32, halign: 'right', fontStyle: 'bold' }
                }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 5: Cost of Goods (COG)
        if (selectedLcCostOfGoods.length > 0) {
            renderTableTag("COST OF GOODS (COG)", [14, 165, 233]);

            const cogMap = {};
            selectedLcCostOfGoods.forEach(rec => {
                const prodName = (rec.product || 'Other Products').trim();
                if (!cogMap[prodName]) {
                    cogMap[prodName] = { productName: prodName, records: [], totalQty: 0, totalNetBill: 0 };
                }
                const costingKgVal = typeof getRecCostingKg === 'function'
                    ? getRecCostingKg(rec)
                    : (Math.round(parseFloat(rec.costingKg || 0) * 100) / 100);
                const qty = parseFloat(rec.quantity || 0);
                const rowNetBill = Math.round(costingKgVal * qty);
                cogMap[prodName].records.push({ ...rec, costingKgVal, qty, rowNetBill });
                cogMap[prodName].totalQty += qty;
                cogMap[prodName].totalNetBill += rowNetBill;
            });
            const cogGroups = Object.values(cogMap);

            const cogBody = [];
            cogGroups.forEach(group => {
                if (cogGroups.length > 1) {
                    cogBody.push([
                        { content: `PRODUCT: ${group.productName.toUpperCase()}`, colSpan: 6, styles: { fontStyle: 'bold', fillColor: [240, 249, 255], textColor: [2, 132, 199] } }
                    ]);
                }
                group.records.forEach(rec => {
                    cogBody.push([
                        formatDate(rec.date),
                        `${rec.invoiceNo || '-'} / ${rec.truckNo || '-'}`,
                        `${rec.product || '-'} (${rec.brand || '-'})`,
                        `Tk ${rec.costingKgVal.toFixed(2)}`,
                        `${Math.round(rec.qty).toLocaleString()} KG`,
                        `Tk ${rec.rowNetBill.toLocaleString('en-IN')}`
                    ]);
                });
                if (cogGroups.length > 1) {
                    const avgCost = group.totalQty > 0 ? (group.totalNetBill / group.totalQty) : 0;
                    cogBody.push([
                        { content: `Subtotal (${group.productName})`, colSpan: 3, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } },
                        { content: `Tk ${avgCost.toFixed(2)}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } },
                        { content: `${Math.round(group.totalQty).toLocaleString()} KG`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } },
                        { content: `Tk ${Math.round(group.totalNetBill).toLocaleString('en-IN')}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [248, 250, 252] } }
                    ]);
                }
            });

            // Grand Total
            cogBody.push([
                { content: 'Total Cost of Goods (COG)', colSpan: 3, styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249] } },
                { content: `Tk ${(totalLcCostOfGoodsQty > 0 ? (totalLcCostOfGoodsAmount / totalLcCostOfGoodsQty) : 0).toFixed(2)}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249] } },
                { content: `${Math.round(totalLcCostOfGoodsQty).toLocaleString()} KG`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249] } },
                { content: `Tk ${Math.round(totalLcCostOfGoodsAmount).toLocaleString('en-IN')}`, styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249] } }
            ]);

            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Date', 'Invoice / Truck', 'Product & Brand', 'Cost/KG', 'Quantity', 'Net Bill']],
                body: cogBody,
                theme: 'grid',
                headStyles: { fillColor: [14, 165, 233], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: {
                    0: { cellWidth: 22 },
                    1: { cellWidth: 52 },
                    2: { cellWidth: 50 },
                    3: { cellWidth: 18, halign: 'right' },
                    4: { cellWidth: 22, halign: 'right' },
                    5: { cellWidth: 26, halign: 'right', fontStyle: 'bold' }
                }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 6: LC Receive History
        if (selectedLcStocks.length > 0) {
            renderTableTag("LC RECEIVE HISTORY", [85, 105, 125]);
            const totalRecvQty = Math.round(selectedLcStocks.reduce((s, i) => s + (parseFloat(i.quantity) || 0), 0)).toLocaleString();
            const totalShortQty = Math.round(selectedLcStocks.reduce((s, i) => s + (parseFloat(i.sweepedQuantity) || 0), 0)).toLocaleString();
            const totalInhouseQty = Math.round(selectedLcStocks.reduce((s, i) => s + Math.max(0, (parseFloat(i.quantity) || 0) - (parseFloat(i.sweepedQuantity) || 0)), 0)).toLocaleString();
            const totalRecvVal = Math.round(totalLcReceiveAmount).toLocaleString('en-IN');

            const lcReceiveHistoryRows = selectedLcStocks.map(item => {
                const qty = parseFloat(item.quantity) || 0;
                const shortQty = parseFloat(item.sweepedQuantity) || 0;
                const inhouseQty = (item.inHouseQuantity !== undefined && item.inHouseQuantity !== null) ? (parseFloat(item.inHouseQuantity) || 0) : Math.max(0, qty - shortQty);
                const prodName = item.productName || item.product || '-';
                const brandName = item.brand || item.brandName || '-';
                const price = parseFloat(item.purchasedPrice) || 0;
                const totalVal = inhouseQty * price;
                return [
                    formatDate(item.date || item.createdAt),
                    item.invoiceNo || '-',
                    `${prodName} (${brandName})`,
                    `${Math.round(qty).toLocaleString()} KG`,
                    `${Math.round(shortQty).toLocaleString()} KG`,
                    `${Math.round(inhouseQty).toLocaleString()} KG`,
                    `Tk ${Math.round(totalVal).toLocaleString('en-IN')}`
                ];
            });

            lcReceiveHistoryRows.push([
                { content: 'Total Received', colSpan: 3, styles: { fontStyle: 'bold', halign: 'right' } },
                { content: `${totalRecvQty} KG`, styles: { fontStyle: 'bold' } },
                { content: `${totalShortQty} KG`, styles: { fontStyle: 'bold' } },
                { content: `${totalInhouseQty} KG`, styles: { fontStyle: 'bold' } },
                { content: `Tk ${totalRecvVal}`, styles: { fontStyle: 'bold' } }
            ]);

            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Date', 'Invoice No', 'Product & Brand', 'Arrival Qty', 'Short Qty', 'Inhouse Qty', 'Total Value (BDT)']],
                body: lcReceiveHistoryRows,
                theme: 'grid',
                headStyles: { fillColor: [85, 105, 125], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 7: Sales History
        if (selectedLcSales.length > 0) {
            renderTableTag("SALES HISTORY", [34, 197, 94]);
            const totalQtyNum = totalLcSalesQty || selectedLcSales.reduce((s, i) => s + (parseFloat(i.quantity) || 0), 0);
            const avgRateText = totalQtyNum > 0
                ? `Tk ${(totalLcSalesAmount / totalQtyNum).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : '-';
            const salesFooterRows = [
                [
                    { content: 'Total Sales', colSpan: 3, styles: { fontStyle: 'bold', halign: 'right' } },
                    { content: `${Math.round(totalQtyNum).toLocaleString()}`, styles: { fontStyle: 'bold' } },
                    { content: avgRateText, styles: { fontStyle: 'bold' } },
                    { content: `Tk ${Math.round(totalLcSalesAmount).toLocaleString('en-IN')}`, styles: { fontStyle: 'bold' } }
                ]
            ];
            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Date', 'Invoice / Customer', 'Product & Brand', 'Quantity', 'Rate', 'Total Revenue (BDT)']],
                body: [
                    ...selectedLcSales.map(sale => [
                        formatDate(sale.date),
                        `${sale.invoiceNo || '-'} / ${sale.customerName || '-'}`,
                        `${sale.productName || '-'} (${sale.brandName || '-'})`,
                        `${Math.round(sale.quantity || 0).toLocaleString()}`,
                        `Tk ${Number(sale.unitPrice || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
                        `Tk ${Math.round(sale.totalAmount || 0).toLocaleString('en-IN')}`
                    ]),
                    ...salesFooterRows
                ],
                theme: 'grid',
                headStyles: { fillColor: [34, 197, 94], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 7.1: Return Sales (if any)
        if (selectedLcReturns && selectedLcReturns.length > 0) {
            renderTableTag("RETURN SALES", [225, 29, 72]);
            autoTable(doc, {
                startY: currentY,
                margin: { left: margin, right: margin },
                head: [['Date', 'Invoice / Customer', 'Product & Brand', 'Return Qty', 'Return Amount (BDT)']],
                body: [
                    ...selectedLcReturns.map(ret => [
                        formatDate(ret.date),
                        `${ret.invoiceNo || '-'} / ${ret.customerName || '-'} (Return)`,
                        `${ret.productName || '-'} (${ret.brandName || '-'})`,
                        `${Math.round(ret.quantity || 0).toLocaleString()} KG`,
                        `Tk ${Math.round(ret.totalAmount || 0).toLocaleString('en-IN')}`
                    ]),
                    [
                        { content: 'Total Return Sales', colSpan: 3, styles: { fontStyle: 'bold', halign: 'right', textColor: [225, 29, 72] } },
                        { content: `${Math.round(totalLcReturnsQty).toLocaleString()} KG`, styles: { fontStyle: 'bold', textColor: [225, 29, 72] } },
                        { content: `Tk ${Math.round(totalLcReturnsAmount).toLocaleString('en-IN')}`, styles: { fontStyle: 'bold', textColor: [225, 29, 72] } }
                    ]
                ],
                theme: 'grid',
                headStyles: { fillColor: [225, 29, 72], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, lineWidth: 0.1, strokeColor: [255, 255, 255] },
                bodyStyles: { fontSize: 9, textColor: [30, 41, 59] },
                columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } }
            });
            currentY = doc.lastAutoTable.finalY + 6;
        }

        // SECTION 8: LC CONCLUSION (On a New Page as requested)
        if (selectedLc) {
            doc.addPage();

            // --- Brand Header on Conclusion Page (identical to Stock Report) ---
            let concY = margin;
            if (logoImg) {
                doc.addImage(logoImg, 'PNG', margin, concY, 18, 18);
            } else {
                doc.setFillColor(249, 115, 22);
                doc.roundedRect(margin, concY, 18, 18, 3, 3, 'F');
                doc.setTextColor(255, 255, 255);
                doc.setFontSize(16);
                doc.setFont('helvetica', 'bold');
                doc.text("A", margin + 9, concY + 11, { align: 'center' });
            }

            await preloadFrauncesFont().catch(() => { });
            const isFrauncesLoadedConc = ensureFrauncesFont(doc);

            await preloadBengaliFont().catch(() => { });
            const isBengaliLoaded = ensureBengaliFont(doc);

            const xPos = margin + 22;
            const headerYPos = concY + 11;

            doc.setFontSize(26);
            if (isFrauncesLoadedConc) {
                doc.setFont('Fraunces', 'normal');
            } else {
                doc.setFont('helvetica', 'bold');
            }

            // 1. Subtle drop shadow behind text
            doc.setTextColor(210, 210, 210);
            if (typeof doc.setTextRenderingMode === 'function') {
                doc.setTextRenderingMode(0); // fill only
            }
            doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

            // 2. Main text: Clean orange fill (no black border)
            doc.setTextColor(249, 115, 22); // Orange (#f97316)
            if (typeof doc.setTextRenderingMode === 'function') {
                doc.setTextRenderingMode(0); // fill only
            }
            doc.text("ANI ENTERPRISE", xPos, headerYPos);

            // Contact Info (Right Aligned)
            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(0, 0, 0);
            doc.text([
                "766, H.M Tower, Level-06",
                "Borogola, Bogura, Bangladesh",
                "Tel: +8802588813057",
                "Email: anienterprise051@gmail.com"
            ], pageWidth - margin, concY + 2, { align: 'right', lineHeightFactor: 1.15 });

            // Orange divider line
            let divY = concY + 20;
            doc.setDrawColor(249, 115, 22);
            doc.setLineWidth(0.6);
            doc.line(margin, divY, pageWidth - margin, divY);

            // Title Badge
            let badgeY = divY + 3;
            doc.setFillColor(249, 115, 22);
            doc.roundedRect((pageWidth / 2) - 45, badgeY, 90, 8, 2, 2, 'F');
            doc.setFontSize(11);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(255, 255, 255);
            doc.text("CONCLUSION STATEMENT", pageWidth / 2, badgeY + 5.5, { align: 'center' });

            const conc = conclusionData || calculateLcConclusion({
                selectedLc,
                adjustedLcValues,
                selectedLcCostOfGoods,
                totalLcCostOfGoodsQty,
                totalLcCostOfGoodsAmount,
                selectedLcExpenses,
                totalLcExpensesAmount,
                selectedLcStocks,
                selectedLcSales,
                selectedLcDamages,
                totalLcSalesAmount,
                totalLcSalesQty,
                productSummary,
                profitLossData
            });

            if (conc) {
                const tableWidth = 145;
                const leftPos = (pageWidth - tableWidth) / 2;
                const tkSym = isBengaliLoaded ? '৳' : 'Tk';

                const conclusionRows = [
                    [
                        { content: 'LC No', styles: { fillColor: [254, 220, 150], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: String(conc.lcNo), styles: { fillColor: [254, 220, 150], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Item', styles: { fontStyle: 'bold' } },
                        { content: String(conc.item), styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Supplier', styles: { fontStyle: 'bold' } },
                        { content: String(conc.supplier), styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Total LC Value', styles: { fontStyle: 'bold' } },
                        { content: conc.totalLcValue ? `$ ${Math.round(conc.totalLcValue).toLocaleString('en-US')}` : '-', styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Calculation USD Rate', styles: { fontStyle: 'bold' } },
                        { content: conc.dollarRate ? `${tkSym} ${conc.dollarRate.toFixed(2)}` : `${tkSym} 0.00`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Total Value in BDT', styles: { fontStyle: 'bold' } },
                        { content: `${tkSym} ${Math.round(conc.totalRateKgBdt).toLocaleString('en-US')}`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Total COG IN BDT (C&F/Others)', styles: { fontStyle: 'bold' } },
                        { content: `${tkSym} ${Math.round(conc.totalCogBdt || 0).toLocaleString('en-US')}`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Insurance', styles: { fontStyle: 'bold' } },
                        { content: `${tkSym} ${Math.round(conc.insuranceAmount).toLocaleString('en-US')}`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Total Invest', styles: { fillColor: [217, 225, 242], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${tkSym} ${Math.round(conc.totalInvest).toLocaleString('en-US')}`, styles: { fillColor: [217, 225, 242], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'LC Inv Qty in kg', styles: { fillColor: [217, 225, 242], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${Math.round(conc.invQtyKg).toLocaleString('en-US')} KG`, styles: { fillColor: [217, 225, 242], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Total Rate/kg in BDT', styles: { fillColor: [226, 239, 218], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        {
                            content: conc.isMultiProduct
                                ? (conc.totalRatePerKgMultiline
                                    ? conc.totalRatePerKgMultiline.replace(/৳\s*/g, `${tkSym} `)
                                    : (conc.productWiseRates || []).map(p => `${p.productName} (${p.rateDisplay.replace(/৳\s*/g, `${tkSym} `)})`).join('\n'))
                                : `${tkSym} ${conc.totalRatePerKgBdt.toFixed(2)}`,
                            styles: { fillColor: [226, 239, 218], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' }
                        }
                    ],
                    [
                        { content: 'Rcv Qty in kg', styles: { fontStyle: 'bold' } },
                        { content: `${Math.round(conc.rcvQtyKg).toLocaleString('en-US')} KG`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Short Qty in kg', styles: { fillColor: [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${Math.round(conc.shortQtyKg).toLocaleString('en-US')} KG`, styles: { fillColor: [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Damage Qty in kg', styles: { fillColor: [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${Math.round(conc.damageQtyKg || 0).toLocaleString('en-US')} KG`, styles: { fillColor: [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Sales Qty in kg', styles: { fillColor: [252, 228, 214], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${Math.round(conc.salesQtyKg).toLocaleString('en-US')} KG`, styles: { fillColor: [252, 228, 214], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Sales Value/kg', styles: { fontStyle: 'bold' } },
                        {
                            content: conc.isMultiProduct
                                ? (conc.salesValuePerKgMultiline
                                    ? conc.salesValuePerKgMultiline.replace(/৳\s*/g, `${tkSym} `)
                                    : (conc.productWiseRates || []).map(p => `${p.productName} (${p.salesValueDisplay.replace(/৳\s*/g, `${tkSym} `)})`).join('\n'))
                                : `${tkSym} ${conc.salesValuePerKg.toFixed(2)}`,
                            styles: { halign: 'right', fontStyle: 'bold' }
                        }
                    ],
                    [
                        { content: 'Sales Value', styles: { fillColor: [255, 242, 204], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: `${tkSym} ${Math.round(conc.salesValue).toLocaleString('en-US')}`, styles: { fillColor: [255, 242, 204], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ],
                    [
                        { content: 'Unsold Stock in kg', styles: { fontStyle: 'bold' } },
                        { content: `${Math.round(conc.unsoldStockKg).toLocaleString('en-US')} KG`, styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: 'Unsold Stock Price (Appx)', styles: { fontStyle: 'bold' } },
                        { content: conc.unsoldStockPriceAppx > 0 ? `${tkSym} ${Math.round(conc.unsoldStockPriceAppx).toLocaleString('en-US')}` : '-', styles: { halign: 'right', fontStyle: 'bold' } }
                    ],
                    [
                        { content: conc.profitOrLoss >= 0 ? 'Profit' : 'Loss', styles: { fillColor: conc.profitOrLoss >= 0 ? [226, 239, 218] : [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold' } },
                        { content: conc.profitOrLoss < 0 ? `-${tkSym} ${Math.abs(Math.round(conc.profitOrLoss)).toLocaleString('en-US')}` : `${tkSym} ${Math.round(conc.profitOrLoss).toLocaleString('en-US')}`, styles: { fillColor: conc.profitOrLoss >= 0 ? [226, 239, 218] : [254, 185, 185], textColor: [0, 0, 0], fontStyle: 'bold', halign: 'right' } }
                    ]
                ];

                autoTable(doc, {
                    startY: badgeY + 12,
                    margin: { left: leftPos, right: leftPos },
                    body: conclusionRows,
                    theme: 'grid',
                    styles: {
                        font: isBengaliLoaded ? 'NotoSansBengali' : 'helvetica',
                        lineWidth: 0.15,
                        lineColor: [226, 232, 240],
                        cellPadding: 2.2,
                        fontSize: 9,
                        textColor: [30, 41, 59],
                        valign: 'middle'
                    },
                    columnStyles: {
                        0: { cellWidth: 85, fontStyle: 'bold' },
                        1: { cellWidth: 60, halign: 'right' }
                    }
                });
            }
        }

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - PROFIT & LOSS STATEMENT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `Profit_Loss_Report`);
    } catch (err) {
        console.error("Error generating Profit Loss PDF:", err);
        alert(`Failed to generate Profit Loss PDF: ${err.message}`);
    }
};

export const generateSupplierProfileReportPDF = async (supplier, records, filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Load company logo (same as Stock Report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (#f97316)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 50, y, 100, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("SUPPLIER TRANSACTION REPORT", pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        const expList = Array.isArray(supplier?.exporters) && supplier.exporters.length > 0
            ? supplier.exporters.join(', ')
            : (supplier?.exporter || '-');
        const exporterTagText = expList;

        // Center: Exporter Pill Tag
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const tagTW = doc.getTextWidth(exporterTagText);
        const pillW = Math.min(tagTW + 14, pageWidth - margin * 2);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(exporterTagText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on & Active Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        let rightFilterY = y + 11;
        if (filters?.product) {
            doc.text(`Product: ${filters.product}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }
        if (filters?.brand) {
            doc.text(`Brand: ${filters.brand}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }
        if (filters?.lcNo) {
            doc.text(`LC No: ${filters.lcNo}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }

        // Left Side: Date Range (top of Supplier) & Supplier Details
        let yPos = y + 11;
        const labelX = margin;
        const colonX = margin + 22;
        const valX = margin + 25;

        doc.setFontSize(9.5);
        doc.setTextColor(0, 0, 0);

        // 1. Date Range on Top of Supplier
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range", labelX, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        const startStr = formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate);
        const endStr = formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate);
        doc.text(`${startStr} to ${endStr}`, valX, yPos);

        // 2. Supplier Row
        yPos += 5;
        doc.setFont('helvetica', 'bold');
        doc.text("Supplier", labelX, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(supplier?.name || '-', valX, yPos);

        // 3. Contact Person
        if (supplier?.contactPerson) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Contact", labelX, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(supplier.contactPerson, valX, yPos);
        }

        // 4. Phone
        if (supplier?.phone) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Phone", labelX, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(supplier.phone, valX, yPos);
        }

        const startTableY = Math.max(yPos, rightFilterY) + 4;

        const tableHeaders = [
            ['Date', 'Invoice No', 'LC No', 'Product', 'Brand', 'Invoice Qty (KG)', 'Receive Qty (KG)', 'Total Bill']
        ];

        let totalInv = 0;
        let totalRec = 0;
        let totalBill = 0;

        const tableRows = (records || []).map(r => {
            const invQty = parseFloat(r.invoiceQty) || 0;
            const recQty = parseFloat(r.receiveQty) || 0;
            const bill = parseFloat(r.totalBill) || 0;

            totalInv += invQty;
            totalRec += recQty;
            totalBill += bill;

            return [
                formatDate(r.date),
                r.invoiceNo || '-',
                r.lcNo || '-',
                r.product || '-',
                r.brand || '-',
                invQty > 0 ? `${Math.round(invQty).toLocaleString()} KG` : '0 KG',
                recQty > 0 ? `${Math.round(recQty).toLocaleString()} KG` : '0 KG',
                bill > 0 ? `${bill.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${r.currency || ''}` : '-'
            ];
        });

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalInv ? `${Math.round(totalInv).toLocaleString('en-US')} KG` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalRec ? `${Math.round(totalRec).toLocaleString('en-US')} KG` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalBill ? `${totalBill.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—', styles: { halign: 'right', fontStyle: 'bold' } }
        ];

        autoTable(doc, {
            startY: startTableY,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            theme: 'grid',
            margin: { left: margin, right: margin },
            styles: {
                fontSize: 9,
                cellPadding: 1.5,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 26, halign: 'center' },
                1: { cellWidth: 36, halign: 'center' },
                2: { cellWidth: 36, halign: 'center' },
                3: { cellWidth: 50 },
                4: { cellWidth: 40 },
                5: { cellWidth: 33, halign: 'right' },
                6: { cellWidth: 33, halign: 'right' },
                7: { cellWidth: 33, halign: 'right' }
            }
        });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text('M/S ANI ENTERPRISE - SUPPLIER TRANSACTION REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `Supplier_Profile_${supplier?.name || 'Supplier'}`);
    } catch (err) {
        console.error("Error generating Supplier Profile Report PDF:", err);
        alert(`Failed to generate Supplier Report PDF: ${err.message}`);
    }
};

export const generateExporterProfileReportPDF = async (exporter, records, filters = {}) => {
    try {
        const doc = new jsPDF({ orientation: 'l', unit: 'mm', format: 'a4' });
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 5;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 50, y, 100, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("EXPORTER TRANSACTION REPORT", pageWidth / 2, y + 5, { align: 'center' });

        y += 14;

        // Center: Filter LC No Tag (if filtered by LC)
        if (filters?.lcNo) {
            const lcTagText = `LC NO: ${filters.lcNo}`;
            doc.setFontSize(8.5);
            doc.setFont('helvetica', 'bold');
            const tagTW = doc.getTextWidth(lcTagText);
            const pillW = Math.min(tagTW + 14, pageWidth - margin * 2);
            doc.setFillColor(241, 245, 249);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.3);
            doc.roundedRect((pageWidth / 2) - (pillW / 2), y - 3, pillW, 6, 1.5, 1.5, 'FD');
            doc.setTextColor(30, 41, 59);
            doc.text(lcTagText, pageWidth / 2, y + 1.2, { align: 'center' });
        }

        // Right Side: Printed on & Active Filters
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y, { align: 'right' });

        let rightFilterY = y + 5;
        if (filters?.supplier) {
            doc.text(`Supplier: ${filters.supplier}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }
        if (filters?.product) {
            doc.text(`Product: ${filters.product}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }
        if (filters?.brand) {
            doc.text(`Brand: ${filters.brand}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }
        if (filters?.port) {
            doc.text(`Port: ${filters.port}`, pageWidth - margin, rightFilterY, { align: 'right' });
            rightFilterY += 4.5;
        }

        // Left Side: Date Range & Exporter Details
        let yPos = y;
        const labelX = margin;
        const colonX = margin + 22;
        const valX = margin + 25;

        doc.setFontSize(9.5);
        doc.setTextColor(0, 0, 0);

        // 1. Date Range
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range", labelX, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        const startStr = formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate);
        const endStr = formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate);
        doc.text(`${startStr} to ${endStr}`, valX, yPos);

        // 2. Exporter Name
        yPos += 5;
        doc.setFont('helvetica', 'bold');
        doc.text("Exporter", labelX, yPos);
        doc.text(":", colonX, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(exporter?.name || '-', valX, yPos);

        // 3. Contact Person
        if (exporter?.contactPerson) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Contact", labelX, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(exporter.contactPerson, valX, yPos);
        }

        // 4. Phone
        if (exporter?.phone) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Phone", labelX, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(exporter.phone, valX, yPos);
        }

        // 5. Address
        if (exporter?.address) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Address", labelX, yPos);
            doc.text(":", colonX, yPos);
            doc.setFont('helvetica', 'normal');
            const addrLines = doc.splitTextToSize(exporter.address, 160);
            doc.text(addrLines, valX, yPos);
            yPos += (addrLines.length - 1) * 4.2;
        }

        const startTableY = Math.max(yPos, rightFilterY) + 6;

        const tableHeaders = [
            ['Date', 'Invoice No', 'LC No', 'Supplier', 'Port', 'Product', 'Brand', 'Total Bill', 'Truck', 'Bag', 'Qty (KG)', 'Rate (TK)', 'Total (TK)', 'Balance (TK)']
        ];

        let totalBillSum = 0;
        let totalBagSum = 0;
        let totalQtySum = 0;
        let totalAmountSum = 0;
        let runningBalance = 0;

        const tableRows = (records || []).map(r => {
            const rowTotal = (parseFloat(r.rate) || 0) * (parseFloat(r.qty) || 0);
            runningBalance += rowTotal;
            const bill = parseFloat(r.totalBill) || 0;
            const bag = parseFloat(r.bag) || 0;
            const qty = parseFloat(r.qty) || 0;

            totalBillSum += bill;
            totalBagSum += bag;
            totalQtySum += qty;
            totalAmountSum += rowTotal;

            return [
                formatDate(r.date),
                r.invoiceNo || '-',
                r.lcNo || '-',
                r.supplier || '-',
                r.port || '-',
                r.product || '-',
                r.brand || '-',
                bill > 0 ? `${bill.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${r.currency || ''}` : '-',
                r.truck || '-',
                bag > 0 ? Math.round(bag).toLocaleString('en-US') : '-',
                qty > 0 ? Math.round(qty).toLocaleString('en-US') : '-',
                r.rate ? `${parseFloat(r.rate).toLocaleString('en-IN')}` : '-',
                rowTotal > 0 ? `${rowTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '-',
                (r.source !== 'sale' && runningBalance > 0) ? `${runningBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '-'
            ];
        });

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalBillSum ? `${totalBillSum.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '—', styles: { halign: 'center', fontStyle: 'bold' } },
            { content: totalBagSum ? `${Math.round(totalBagSum).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalQtySum ? `${Math.round(totalQtySum).toLocaleString('en-US')}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '—', styles: { halign: 'center', fontStyle: 'bold' } },
            { content: totalAmountSum ? `${totalAmountSum.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '—', styles: { halign: 'right', fontStyle: 'bold' } },
            { content: totalAmountSum ? `${totalAmountSum.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '—', styles: { halign: 'right', fontStyle: 'bold' } }
        ];

        autoTable(doc, {
            startY: startTableY,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            theme: 'grid',
            margin: { left: margin, right: margin },
            styles: {
                fontSize: 7.5,
                cellPadding: 1.2,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 18, halign: 'center' },
                1: { cellWidth: 24, halign: 'center' },
                2: { cellWidth: 22, halign: 'center' },
                3: { cellWidth: 25 },
                4: { cellWidth: 14, halign: 'center' },
                5: { cellWidth: 22 },
                6: { cellWidth: 22 },
                7: { cellWidth: 25, halign: 'right' },
                8: { cellWidth: 12, halign: 'center' },
                9: { cellWidth: 14, halign: 'right' },
                10: { cellWidth: 18, halign: 'right' },
                11: { cellWidth: 18, halign: 'right' },
                12: { cellWidth: 26, halign: 'right' },
                13: { cellWidth: 27, halign: 'right' }
            }
        });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text('M/S ANI ENTERPRISE - EXPORTER TRANSACTION REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `Exporter_Profile_${exporter?.name || 'Exporter'}`);
    } catch (err) {
        console.error("Error generating Exporter Profile Report PDF:", err);
        alert(`Failed to generate Exporter Report PDF: ${err.message}`);
    }
};

export const generateLCExpenseReportPDF = (expenses = [], filters = {}, searchQuery = '') => {
    try {
        const doc = new jsPDF('p', 'mm', 'a4');

        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 40, 29, 80, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("LC EXPENSE REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Section ---
        let yPos = 45;
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Total Records:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text((expenses.length || 0).toString(), margin + 25, yPos);

        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'bold');
        doc.text("Printed on:", pageWidth - margin - 45, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(printDateStr, pageWidth - margin - 23, yPos);

        if (filters?.startDate || filters?.endDate) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, margin + 25, yPos);
        }

        if (filters?.lcNo) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 25, yPos);
        }

        if (filters?.expenseHead) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Expense Head:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.expenseHead, margin + 25, yPos);
        }

        // --- Table Data (Ascending by Date) ---
        const sortedExpenses = [...expenses].sort((a, b) => new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0));

        let grandTotal = 0;
        const tableRows = sortedExpenses.map((exp, idx) => {
            const amt = parseFloat(exp.amount) || 0;
            grandTotal += amt;

            return [
                idx + 1,
                formatDate(exp.date),
                String(exp.lcNo || '-').trim(),
                String(exp.expenseHead || '-').trim(),
                String(exp.displayName || exp.name || exp.bankName || exp.cnfAgent || '-').trim(),
                String(exp.remarks || exp.description || '-').trim(),
                amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            ];
        });

        const tableHeaders = [
            ['SL', 'Date', 'LC No', 'Expense Head', 'Name', 'Remarks', 'Amount (Tk)']
        ];

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 6, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
        ];

        autoTable(doc, {
            startY: yPos + 8,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            showFoot: 'lastPage',
            theme: 'grid',
            styles: {
                fontSize: 9,
                cellPadding: 2,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 9,
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 9,
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 10, halign: 'center', valign: 'middle' }, // SL
                1: { cellWidth: 22, halign: 'center', valign: 'middle' }, // Date
                2: { cellWidth: 28, halign: 'center', valign: 'middle', fontStyle: 'bold' }, // LC No
                3: { cellWidth: 36, halign: 'left', valign: 'middle' },   // Expense Head
                4: { cellWidth: 36, halign: 'left', valign: 'middle' },   // Name
                5: { cellWidth: 30, halign: 'left', valign: 'middle' },   // Remarks
                6: { cellWidth: 28, halign: 'right', valign: 'middle', fontStyle: 'bold' }  // Amount
            },
            margin: { left: margin, right: margin }
        });

        // Signatures at bottom
        let finalY = doc.lastAutoTable.finalY + 20;
        if (finalY + 25 > pageHeight) {
            doc.addPage();
            finalY = 20;
        }

        const sigWidth = 45;
        const sigY = finalY + 15;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setLineDashPattern([], 0);
        doc.text("Prepared By", margin + (sigWidth / 2), sigY + 5, { align: 'center' });
        doc.text("Checked By", pageWidth / 2, sigY + 5, { align: 'center' });
        doc.text("Authorized Signature", pageWidth - margin - (sigWidth / 2), sigY + 5, { align: 'center' });

        // Page numbering
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text('M/S ANI ENTERPRISE - LC EXPENSE REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `LC_Expense_Report${searchQuery ? '_' + searchQuery : ''}`);
    } catch (err) {
        console.error("Error generating LC Expense Report PDF:", err);
        alert(`Failed to generate LC Expense Report PDF: ${err.message}`);
    }
};

export const generateMarginReturnReportPDF = (records = [], filters = {}, totals = {}, lcMarginMap = {}, searchQuery = '') => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDate = (dateString) => {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // --- Header ---
        doc.setFontSize(22);
        doc.setFont('helvetica', 'bold');
        doc.text("M/S ANI ENTERPRISE", pageWidth / 2, 14, { align: 'center' });

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0);
        doc.text("766, H.M Tower, Level-06, Borogola, Bogura-5800, Bangladesh", pageWidth / 2, 20, { align: 'center' });
        doc.text("+8802588813057, anienterprise051@gmail.com, www.anienterprises.com.bd", pageWidth / 2, 25, { align: 'center' });

        // Separator
        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.line(margin, 32, pageWidth - margin, 32);

        // Report Title
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0);
        doc.rect(pageWidth / 2 - 45, 29, 90, 8, 'FD');
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.text("MARGIN RETURN REPORT", pageWidth / 2, 34, { align: 'center' });

        // --- Info Section ---
        let yPos = 44;
        doc.setFontSize(9);

        doc.setFont('helvetica', 'bold');
        doc.text("Total Records:", margin, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text((records.length || 0).toString(), margin + 25, yPos);

        const printDateStr = formatDate(new Date().toISOString().split('T')[0]);
        doc.setFont('helvetica', 'bold');
        doc.text("Printed on:", pageWidth - margin - 50, yPos);
        doc.setFont('helvetica', 'normal');
        doc.text(printDateStr, pageWidth - margin - 28, yPos);

        if (filters?.startDate || filters?.endDate) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Date Range:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(`${formatDate(filters.startDate) === '-' ? 'Start' : formatDate(filters.startDate)} to ${formatDate(filters.endDate) === '-' ? 'Present' : formatDate(filters.endDate)}`, margin + 25, yPos);
        }

        if (filters?.lcNo) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("LC No:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.lcNo, margin + 25, yPos);
        }

        if (filters?.bankName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Bank:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.bankName, margin + 25, yPos);
        }

        if (filters?.importerName) {
            yPos += 5;
            doc.setFont('helvetica', 'bold');
            doc.text("Importer:", margin, yPos);
            doc.setFont('helvetica', 'normal');
            doc.text(filters.importerName, margin + 25, yPos);
        }

        // --- Table Data (Ascending by Date) ---
        const sortedRecords = [...records].sort((a, b) => new Date(a.returnDate || a.createdAt || 0) - new Date(b.returnDate || b.createdAt || 0));

        let grandTotal = 0;
        const tableRows = sortedRecords.map((r, idx) => {
            const lcDetails = lcMarginMap[r.lcId] || {};
            const amt = parseFloat(r.returnAmount) || 0;
            grandTotal += amt;

            return [
                idx + 1,
                formatDate(r.returnDate),
                String(r.lcNo || '-').trim(),
                String(r.importerName || lcDetails.importerName || '-').trim(),
                String(lcDetails.productName || r.productName || '-').trim(),
                String(r.bankName || lcDetails.bankName || '-').trim(),
                String(lcDetails.bankBranch || r.bankBranch || '-').trim(),
                String(lcDetails.accountNo || r.accountNo || '-').trim(),
                amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                String(r.remarks || '-').trim()
            ];
        });

        const tableHeaders = [
            ['SL', 'Date', 'LC No', 'Importer', 'Product', 'Bank', 'Branch', 'A/C No', 'Return Amount (Tk)', 'Remarks']
        ];

        const footerRow = [
            { content: 'GRAND TOTAL', colSpan: 8, styles: { halign: 'right', fontStyle: 'bold' } },
            { content: grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
            { content: '', styles: { halign: 'left' } }
        ];

        autoTable(doc, {
            startY: yPos + 4,
            head: tableHeaders,
            body: tableRows,
            foot: [footerRow],
            showFoot: 'lastPage',
            theme: 'grid',
            styles: {
                fontSize: 8.5,
                cellPadding: 1.5,
                textColor: [0, 0, 0],
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 8.5,
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.1
            },
            footStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                fontSize: 8.5,
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 10, halign: 'center', valign: 'middle' }, // SL
                1: { cellWidth: 20, halign: 'center', valign: 'middle' }, // Date
                2: { cellWidth: 26, halign: 'center', valign: 'middle', fontStyle: 'bold' }, // LC No
                3: { cellWidth: 32, halign: 'left', valign: 'middle' },   // Importer
                4: { cellWidth: 32, halign: 'left', valign: 'middle' },   // Product
                5: { cellWidth: 20, halign: 'left', valign: 'middle' },   // Bank
                6: { cellWidth: 20, halign: 'left', valign: 'middle' },   // Branch
                7: { cellWidth: 26, halign: 'left', valign: 'middle' },   // A/C No
                8: { cellWidth: 34, halign: 'right', valign: 'middle', fontStyle: 'bold' }, // Return Amount
                9: { cellWidth: 57, halign: 'left', valign: 'middle' }    // Remarks
            },
            margin: { left: margin, right: margin }
        });

        // Signatures at bottom
        let finalY = doc.lastAutoTable.finalY + 18;
        if (finalY + 25 > pageHeight) {
            doc.addPage();
            finalY = 20;
        }

        const sigWidth = 45;
        const sigY = finalY + 15;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setLineDashPattern([], 0);
        doc.text("Prepared By", margin + (sigWidth / 2), sigY + 5, { align: 'center' });
        doc.text("Checked By", pageWidth / 2, sigY + 5, { align: 'center' });
        doc.text("Authorized Signature", pageWidth - margin - (sigWidth / 2), sigY + 5, { align: 'center' });

        // Page numbering
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text('M/S ANI ENTERPRISE - MARGIN RETURN REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        openPdfDocument(doc, `Margin_Return_Report${searchQuery ? '_' + searchQuery : ''}`);
    } catch (err) {
        console.error("Error generating Margin Return Report PDF:", err);
        alert(`Failed to generate Margin Return Report PDF: ${err.message}`);
    }
};

export const generateInsuranceHistoryReportPDF = async ({
    companyName = '',
    policyType = '',
    email = '',
    activeTab = 'lcs',
    records = [],
    aggregates = {},
    filters = {},
    lcRecords = [],
    insurancePayments = [],
    getLcCoverNote = () => '-',
    getLcRevisedCoverNotes = () => [],
    getLcAmendmentDates = () => [],
    getLcInsuranceStatus = () => 'not paid'
}) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');
        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        const formatD = (d) => {
            if (!d) return '-';
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return String(d);
            const day = String(dt.getDate()).padStart(2, '0');
            const month = String(dt.getMonth() + 1).padStart(2, '0');
            const year = dt.getFullYear();
            return `${day}/${month}/${year}`;
        };

        // Load company logo (same as stock report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // Logo
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main brand title (Orange)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge (centered over divider line like Stock Report)
        const reportTitle = activeTab === 'payments' ? 'INSURANCE PAYMENT HISTORY REPORT' : 'INSURANCE LC HISTORY REPORT';
        const titleBoxWidth = 90;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - (titleBoxWidth / 2), y - 4, titleBoxWidth, 8, 2, 2, 'F');
        doc.setFontSize(10.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(reportTitle, pageWidth / 2, y + 1.2, { align: 'center' });

        // Centered Date Range Pill (matching Stock Report)
        y += 8;
        const startStr = formatD(filters?.startDate) === '-' ? 'Start' : formatD(filters?.startDate);
        const endStr = formatD(filters?.endDate) === '-' ? 'Present' : formatD(filters?.endDate);
        const dateRangeStr = (filters?.startDate || filters?.endDate)
            ? `Date: ${startStr} — ${endStr}`
            : `Date: All Time`;

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        const filterTW = doc.getTextWidth(dateRangeStr);
        const datePillW = Math.min(filterTW + 14, pageWidth - margin * 2);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (datePillW / 2), y, datePillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(dateRangeStr, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed On
        const printDateStr = formatD(new Date());
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${printDateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // Centered Company Badge (Orange pill matching Stock Report WAREHOUSE: ... tag)
        y += 8;
        const compLabel = (companyName || '').toUpperCase();
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        const compTW = doc.getTextWidth(compLabel);
        const compPillW = compTW + 16;
        const compBoxX = (pageWidth - compPillW) / 2;

        doc.setFillColor(249, 115, 22);
        doc.roundedRect(compBoxX, y, compPillW, 6.5, 1.5, 1.5, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text(compLabel, pageWidth / 2, y + 4.5, { align: 'center' });

        // Left Side: Filter LC No (after company name badge)
        if (filters?.lcNo) {
            y += 6.5;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(0, 0, 0);
            doc.text("LC No", margin, y + 1);
            doc.text(":", margin + 14, y + 1);
            doc.setFont('helvetica', 'normal');
            doc.text(String(filters.lcNo), margin + 18, y + 1);
        }

        // 2 Summary Boxes (One for Premium, One for Return) - Reduced width & centered
        let yPos = y + 8;
        const boxW = 95;
        const boxGap = 8;
        const totalBoxesW = (boxW * 2) + boxGap;
        const startX = (pageWidth - totalBoxesW) / 2;
        const boxH = 17.5;

        const pBoxX = startX;
        const rBoxX = startX + boxW + boxGap;

        // --- Box 1: Premium Summary ---
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.2);
        doc.rect(pBoxX, yPos, boxW, boxH, 'FD');
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);

        const pRows = [
            { label: 'TOTAL PREMIUM', val: (aggregates?.totalPremium || 0).toLocaleString('en-IN') },
            { label: 'PAID PREMIUM', val: (aggregates?.paidPremium || 0).toLocaleString('en-IN') },
            { label: 'PREMIUM BALANCE', val: (aggregates?.premiumBalance || 0).toLocaleString('en-IN') }
        ];

        pRows.forEach((r, i) => {
            const rowY = yPos + 4.8 + (i * 4.8);
            doc.text(r.label, pBoxX + 5, rowY);
            doc.text(":", pBoxX + 44, rowY);
            doc.text(r.val, pBoxX + 48, rowY);
        });

        // --- Box 2: Return Summary ---
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.2);
        doc.rect(rBoxX, yPos, boxW, boxH, 'FD');
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0, 0, 0);

        const rRows = [
            { label: 'RETURN AMOUNT', val: (aggregates?.returnAmount || 0).toLocaleString('en-IN') },
            { label: 'PAID RETURN', val: (aggregates?.paidReturn || 0).toLocaleString('en-IN') },
            { label: 'RETURN BALANCE', val: (aggregates?.returnBalance || 0).toLocaleString('en-IN') }
        ];

        rRows.forEach((r, i) => {
            const rowY = yPos + 4.8 + (i * 4.8);
            doc.text(r.label, rBoxX + 5, rowY);
            doc.text(":", rBoxX + 44, rowY);
            doc.text(r.val, rBoxX + 48, rowY);
        });

        // Table building
        const tableRows = [];
        if (activeTab === 'payments') {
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

                tableRows.push([
                    idx + 1,
                    formatD(p.date),
                    p.lcNo || '-',
                    p.method || '-',
                    (p.reference || '').trim() || '-',
                    grossVal > 0 ? grossVal.toLocaleString('en-IN') : '-',
                    returnVal > 0 ? returnVal.toLocaleString('en-IN') : '0.00',
                    paidVal.toLocaleString('en-IN'),
                    adjVal > 0 ? adjVal.toLocaleString('en-IN') : '-',
                    p.status || 'Adjusted'
                ]);
            });

            tableRows.push([
                { content: 'TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumGross.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumReturn.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumPaid.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumAdj.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos + boxH + 4,
                head: [['SL', 'Date', 'LC No', 'Method', 'Reference', 'Gross Premium', 'Return Amount', 'Paid', 'Adjusted', 'Status']],
                body: tableRows,
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.5,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9,
                    halign: 'center'
                },
                columnStyles: {
                    0: { cellWidth: 8, halign: 'center' },
                    1: { cellWidth: 22, halign: 'center' },
                    2: { cellWidth: 32, halign: 'left' },
                    3: { cellWidth: 24, halign: 'center' },
                    4: { cellWidth: 30, halign: 'left' },
                    5: { cellWidth: 34, halign: 'right' },
                    6: { cellWidth: 34, halign: 'right' },
                    7: { cellWidth: 32, halign: 'right' },
                    8: { cellWidth: 32, halign: 'right' },
                    9: { cellWidth: 24, halign: 'center' }
                },
                margin: { left: margin, right: margin }
            });
        } else {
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

                // Dates column
                const openD = formatD(lc.openingDate);
                const amndDates = getLcAmendmentDates(lc);
                const dateLines = [openD, ...amndDates].filter(Boolean).join('\n');

                // Cover note column
                const cn = getLcCoverNote(lc);
                const rcnList = getLcRevisedCoverNotes(lc);
                const cnLines = [cn, ...rcnList].filter(Boolean).join('\n');

                const status = getLcInsuranceStatus(lc, insurancePayments);

                tableRows.push([
                    idx + 1,
                    dateLines,
                    lc.lcNo || '-',
                    cnLines,
                    lc.exporterName || '-',
                    grossVal > 0 ? grossVal.toLocaleString('en-IN') : '-',
                    netVal > 0 ? netVal.toLocaleString('en-IN') : '-',
                    expVal > 0 ? expVal.toLocaleString('en-IN') : '-',
                    status.toUpperCase()
                ]);
            });

            tableRows.push([
                { content: 'TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumGross.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumNet.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: sumExp.toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos + boxH + 4,
                head: [['SL', 'LC Date', 'LC Number', 'Cover Note No', 'Beneficiary', 'Gross Premium', 'Net Premium', 'Exp. Return', 'Status']],
                body: tableRows,
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.5,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9,
                    halign: 'center'
                },
                columnStyles: {
                    0: { cellWidth: 8, halign: 'center' },
                    1: { cellWidth: 25, halign: 'center' },
                    2: { cellWidth: 30, halign: 'left' },
                    3: { cellWidth: 54, halign: 'left' },
                    4: { cellWidth: 52, halign: 'left', overflow: 'ellipsize' },
                    5: { cellWidth: 28, halign: 'right' },
                    6: { cellWidth: 28, halign: 'right' },
                    7: { cellWidth: 28, halign: 'right' },
                    8: { cellWidth: 24, halign: 'center' }
                },
                margin: { left: margin, right: margin }
            });
        }

        // Signatures
        let finalY = doc.lastAutoTable.finalY + 14;
        if (finalY + 22 > pageHeight) {
            doc.addPage();
            finalY = 20;
        }

        const sigWidth = 45;
        const sigY = finalY + 12;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setLineDashPattern([], 0);
        doc.text("Prepared By", margin + (sigWidth / 2), sigY + 4.5, { align: 'center' });
        doc.text("Checked By", pageWidth / 2, sigY + 4.5, { align: 'center' });
        doc.text("Authorized Signature", pageWidth - margin - (sigWidth / 2), sigY + 4.5, { align: 'center' });

        // Page numbering
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text(`M/S ANI ENTERPRISE - ${companyName.toUpperCase()} REPORT`, margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Insurance_History_Report`);
    } catch (err) {
        console.error("Error generating Insurance History Report PDF:", err);
        alert(`Failed to generate Insurance History Report PDF: ${err.message}`);
    }
};

export const generatePattyCashReportPDF = async (records = [], filters = {}, summary = {}, reportMode = 'details') => {
    try {
        const isShort = reportMode === 'short';
        const doc = new jsPDF({ orientation: isShort ? 'p' : 'l', unit: 'mm', format: 'a4' });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Load Company Logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Brand Header (Identical to other ERP reports) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(isShort ? 21 : 26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main brand title: Orange (#f97316)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Company Address (Right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Report Title Badge (Centered over divider line)
        y += 2;
        const titleBadgeW = isShort ? 95 : 85;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - (titleBadgeW / 2), y, titleBadgeW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(isShort ? "PETTY CASH SHORT REPORT" : "PETTY CASH REPORT", pageWidth / 2, y + 4.9, { align: 'center' });

        y += 9;

        // --- Filter & Date Range Pill ---
        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = filters?.startDate ? formatDate(filters.startDate) : 'Start';
        const endStr = filters?.endDate ? formatDate(filters.endDate) : 'Present';
        const dateRangeStr = (filters?.startDate || filters?.endDate)
            ? `Date: ${startStr} — ${endStr}`
            : `Date: All Time`;

        const filterParts = [dateRangeStr];
        const sourceList = Array.isArray(filters?.sourceModule) ? filters.sourceModule.filter(Boolean) : (filters?.sourceModule ? [filters.sourceModule] : []);
        const typeList = Array.isArray(filters?.type) ? filters.type.filter(Boolean) : (filters?.type ? [filters.type] : []);
        const catList = Array.isArray(filters?.category) ? filters.category.filter(Boolean) : (filters?.category ? [filters.category] : []);

        if (sourceList.length > 0) {
            filterParts.push(`Source: ${sourceList.join(', ')}`);
        }
        if (typeList.length > 0) {
            const typeLabels = typeList.map(t => t === 'inflow' ? 'Cash In' : t === 'transfer' ? 'Transfer' : 'Expense');
            filterParts.push(`Type: ${typeLabels.join(', ')}`);
        }
        if (catList.length > 0) {
            filterParts.push(`Category: ${catList.join(', ')}`);
        }
        const filterText = filterParts.join('   |   ');

        // Center Date / Filter Pill
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 14, pageWidth - margin * 2);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Left Side: Total Records Count
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(55, 65, 81);
        doc.text(`Total Records: ${records.length}`, margin, y + 4.2);

        // Right Side: Printed On
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${dateStr}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // --- Summary Metric Cards (Opening Balance, Total Cash In, Total Cash Out, Closing Balance) ---
        y += 8;
        const openingBal = Number(summary?.openingBalance || 0);
        const totalIn = Number(summary?.totalIn ?? records.filter(r => r.type === 'inflow').reduce((s, r) => s + (parseFloat(r.amount) || 0), 0));
        const totalOut = Number(summary?.totalOut ?? records.filter(r => r.type === 'expense').reduce((s, r) => s + (parseFloat(r.amount) || 0), 0));
        const closingBal = summary?.closingBalance !== undefined ? Number(summary.closingBalance) : (openingBal + totalIn - totalOut);

        const fmtTk = (val) => {
            const num = Number(val || 0);
            const absStr = Math.abs(num).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            return num < 0 ? `-Tk ${absStr}` : `Tk ${absStr}`;
        };

        const boxW = isShort ? 44.5 : 65;
        const boxH = 13;
        const boxGap = isShort ? 4 : 5;
        const totalBoxesW = (boxW * 4) + (boxGap * 3);
        const startX = (pageWidth - totalBoxesW) / 2;
        const cardLabelSize = isShort ? 6.8 : 7.5;
        const cardValueSize = isShort ? 8.8 : 10;

        const cards = [
            {
                label: 'OPENING BALANCE',
                value: fmtTk(openingBal),
                fill: [255, 251, 235],
                draw: [253, 230, 138],
                text: [146, 64, 14]
            },
            {
                label: 'TOTAL CASH IN',
                value: fmtTk(totalIn),
                fill: [240, 253, 244],
                draw: [187, 247, 208],
                text: [22, 101, 52]
            },
            {
                label: 'TOTAL CASH OUT',
                value: fmtTk(totalOut),
                fill: [254, 242, 242],
                draw: [254, 202, 202],
                text: [153, 27, 27]
            },
            {
                label: 'CLOSING BALANCE',
                value: fmtTk(closingBal),
                fill: [239, 246, 255],
                draw: [191, 219, 254],
                text: [30, 64, 175]
            }
        ];

        cards.forEach((card, i) => {
            const cx = startX + i * (boxW + boxGap);
            doc.setFillColor(...card.fill);
            doc.setDrawColor(...card.draw);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, y, boxW, boxH, 2, 2, 'FD');
            doc.setFontSize(cardLabelSize);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...card.text);
            doc.text(card.label, cx + (boxW / 2), y + 4.5, { align: 'center' });
            doc.setFontSize(cardValueSize);
            doc.text(card.value, cx + (boxW / 2), y + 10, { align: 'center' });
        });

        y += boxH + 4;

        // --- Table Data ---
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

            const sumIn = inflowList.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
            const sumOut = expenseList.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
            const sumTransfer = transferList.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
            const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            const sanitizePdfText = (str) => String(str || '')
                .replace(/→/g, 'to')
                .replace(/⇄/g, '')
                .replace(/•/g, '-')
                .trim();

            const formatHead = (r) => {
                const party = sanitizePdfText(r.partyName);
                const cat = sanitizePdfText(r.category);
                const part = sanitizePdfText(r.particulars);
                return party || cat || part || '-';
            };

            const MERGE_MODULES = new Set(['paymentCollection', 'payToCustomer', 'insurancePayment']);
            const mergeShortRows = (list) => {
                const result = [];
                const mergeMap = new Map();
                list.forEach(r => {
                    const src = String(r.sourceModule || 'Patty Cash').trim();
                    const head = formatHead(r);
                    const amt = parseFloat(r.amount) || 0;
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

            const shortTableCommon = {
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.8,
                    textColor: [0, 0, 0],
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9,
                    halign: 'center',
                    valign: 'middle',
                    lineWidth: 0.1
                },
                columnStyles: {
                    0: { cellWidth: 14, halign: 'center', valign: 'middle' },
                    1: { cellWidth: 46, halign: 'left', valign: 'middle', fontStyle: 'bold' },
                    2: { cellWidth: 88, halign: 'left', valign: 'middle' },
                    3: { cellWidth: 42, halign: 'right', valign: 'middle', fontStyle: 'bold' }
                },
                margin: { left: margin, right: margin }
            };

            // Section 1: DEPOSITS / CASH IN (Banner first, then SL | Source | Head | Cash In)
            const depositRows = mergedDeposits.length > 0
                ? mergedDeposits.map((r, idx) => [
                    idx + 1,
                    r.source,
                    r.head,
                    fmt(r.amount)
                ])
                : [[{ content: 'No deposit / cash in transactions found.', colSpan: 4, styles: { halign: 'center', textColor: [120, 120, 120], fontStyle: 'italic' } }]];

            autoTable(doc, {
                ...shortTableCommon,
                startY: y,
                head: [
                    [{
                        content: 'DEPOSITS / CASH IN',
                        colSpan: 4,
                        styles: { fillColor: [220, 252, 231], textColor: [22, 101, 52], fontStyle: 'bold', halign: 'left', fontSize: 9.5 }
                    }],
                    ['SL', 'Source', 'Head', 'Cash In (Tk)']
                ],
                body: depositRows,
                foot: [[
                    { content: 'TOTAL DEPOSITS / CASH IN', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 253, 244], textColor: [22, 101, 52] } },
                    { content: fmt(sumIn), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 253, 244], textColor: [22, 101, 52] } }
                ]],
                showFoot: 'lastPage'
            });

            // Section 2: EXPENSES / CASH OUT (Banner first, then SL | Source | Head | Cash Out)
            const expenseRows = mergedExpenses.length > 0
                ? mergedExpenses.map((r, idx) => [
                    idx + 1,
                    r.source,
                    r.head,
                    fmt(r.amount)
                ])
                : [[{ content: 'No expense / cash out transactions found.', colSpan: 4, styles: { halign: 'center', textColor: [120, 120, 120], fontStyle: 'italic' } }]];

            autoTable(doc, {
                ...shortTableCommon,
                startY: doc.lastAutoTable.finalY + 5,
                head: [
                    [{
                        content: 'EXPENSES / CASH OUT',
                        colSpan: 4,
                        styles: { fillColor: [254, 226, 226], textColor: [153, 27, 27], fontStyle: 'bold', halign: 'left', fontSize: 9.5 }
                    }],
                    ['SL', 'Source', 'Head', 'Cash Out (Tk)']
                ],
                body: expenseRows,
                foot: [[
                    { content: 'TOTAL EXPENSES / CASH OUT', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold', fillColor: [254, 242, 242], textColor: [153, 27, 27] } },
                    { content: fmt(sumOut), styles: { halign: 'right', fontStyle: 'bold', fillColor: [254, 242, 242], textColor: [153, 27, 27] } }
                ]],
                showFoot: 'lastPage'
            });

            // Section 3: Internal Fund Transfers (if any)
            if (transferList.length > 0) {
                const transferRows = transferList.map((r, idx) => [
                    idx + 1,
                    String(r.sourceModule || 'Fund Transfer').trim(),
                    formatHead(r),
                    fmt(parseFloat(r.amount) || 0)
                ]);
                autoTable(doc, {
                    ...shortTableCommon,
                    startY: doc.lastAutoTable.finalY + 5,
                    head: [
                        [{
                            content: 'FUND TRANSFERS (INTERNAL BANK-TO-BANK)',
                            colSpan: 4,
                            styles: { fillColor: [224, 231, 255], textColor: [55, 48, 163], fontStyle: 'bold', halign: 'left', fontSize: 9.5 }
                        }],
                        ['SL', 'Source', 'Head', 'Transfer (Tk)']
                    ],
                    body: transferRows,
                    foot: [[
                        { content: 'TOTAL FUND TRANSFERS (EXCLUDED FROM NET BALANCE)', colSpan: 3, styles: { halign: 'right', fontStyle: 'bold', fillColor: [238, 242, 255], textColor: [55, 48, 163] } },
                        { content: fmt(sumTransfer), styles: { halign: 'right', fontStyle: 'bold', fillColor: [238, 242, 255], textColor: [55, 48, 163] } }
                    ]],
                    showFoot: 'lastPage'
                });
            }

            // Closing Balance Summary Bar
            autoTable(doc, {
                startY: doc.lastAutoTable.finalY + 4,
                theme: 'grid',
                body: [[
                    { content: 'CLOSING BALANCE (OPENING + CASH IN - CASH OUT)', styles: { halign: 'right', fontStyle: 'bold', fontSize: 9.5, textColor: [30, 64, 175], fillColor: [239, 246, 255] } },
                    { content: fmtTk(openingBal + sumIn - sumOut), styles: { halign: 'right', fontStyle: 'bold', fontSize: 10, textColor: [30, 64, 175], fillColor: [239, 246, 255] } }
                ]],
                styles: {
                    cellPadding: 2.2,
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    valign: 'middle'
                },
                columnStyles: {
                    0: { cellWidth: 148 },
                    1: { cellWidth: 42 }
                },
                margin: { left: margin, right: margin }
            });
        } else {
            // --- Details Table Data (Sorted by Date & Entry Sequence Ascending) ---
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

            let runningBal = openingBal;
            let sumIn = 0;
            let sumOut = 0;

            const tableRows = sortedRecords.map((r, idx) => {
                const amt = parseFloat(r.amount) || 0;
                const isInflow = r.type === 'inflow';
                const isTransfer = r.type === 'transfer';
                if (isInflow) {
                    sumIn += amt;
                    runningBal += amt;
                } else if (!isTransfer) {
                    sumOut += amt;
                    runningBal -= amt;
                }

                const typeLabel = isInflow ? 'Cash In' : isTransfer ? 'Transfer' : 'Expense';
                const particularsText = String(r.particulars || '-')
                    .replace(/→/g, 'to')
                    .replace(/⇄/g, '')
                    .replace(/•/g, '-')
                    .trim();
                const bankDetails = r.bankName ? `${r.bankName}${r.branch ? ` (${r.branch})` : ''}${r.accountNo ? ` - ${r.accountNo}` : ''}` : '-';

                return [
                    idx + 1,
                    formatDate(r.date),
                    String(r.voucherNo || '-').trim(),
                    typeLabel,
                    particularsText,
                    String(r.paymentMode || 'Cash').trim(),
                    bankDetails,
                    isInflow ? amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-',
                    !isInflow && !isTransfer ? amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : (isTransfer ? `T: ${amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'),
                    runningBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                ];
            });

            const tableHeaders = [
                ['SL', 'Date', 'Voucher No', 'Type', 'Particulars', 'Method', 'Bank / Account', 'Cash In (Tk)', 'Cash Out (Tk)', 'Balance (Tk)']
            ];

            const footerRow = [
                { content: 'TOTAL SUMMARY', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold' } },
                { content: sumIn.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: sumOut.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } },
                { content: (openingBal + sumIn - sumOut).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), styles: { halign: 'right', fontStyle: 'bold' } }
            ];

            autoTable(doc, {
                startY: y,
                head: tableHeaders,
                body: tableRows,
                foot: [footerRow],
                showFoot: 'lastPage',
                theme: 'grid',
                styles: {
                    fontSize: 9,
                    cellPadding: 1.5,
                    textColor: [0, 0, 0],
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    valign: 'middle'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9,
                    halign: 'center',
                    valign: 'middle',
                    lineWidth: 0.1
                },
                footStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    fontSize: 9,
                    lineWidth: 0.1
                },
                columnStyles: {
                    0: { cellWidth: 7, halign: 'center', valign: 'middle' },
                    1: { cellWidth: 20, halign: 'center', valign: 'middle' },
                    2: { cellWidth: 22, halign: 'center', valign: 'middle', fontStyle: 'bold' },
                    3: { cellWidth: 16, halign: 'center', valign: 'middle' },
                    4: { cellWidth: 84, halign: 'left', valign: 'middle' }, // Particulars
                    5: { cellWidth: 14, halign: 'center', valign: 'middle' },
                    6: { cellWidth: 45, halign: 'left', valign: 'middle' }, // Bank / Account
                    7: { cellWidth: 24, halign: 'right', valign: 'middle', fontStyle: 'bold' },
                    8: { cellWidth: 24, halign: 'right', valign: 'middle', fontStyle: 'bold' },
                    9: { cellWidth: 24, halign: 'right', valign: 'middle', fontStyle: 'bold' }
                },
                margin: { left: margin, right: margin }
            });
        }

        // --- Signatures at Bottom (Positioned cleanly below table) ---
        let sigY = doc.lastAutoTable.finalY + 12;
        if (sigY + 18 > pageHeight - margin) {
            doc.addPage();
            sigY = margin + 18;
        }

        const sigWidth = isShort ? 40 : 45;

        doc.setDrawColor(0);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setLineDashPattern([], 0);
        doc.text("Prepared By", margin + (sigWidth / 2), sigY + 4.5, { align: 'center' });
        doc.text("Checked By", pageWidth / 2, sigY + 4.5, { align: 'center' });
        doc.text("Authorized Signature", pageWidth - margin - (sigWidth / 2), sigY + 4.5, { align: 'center' });

        // --- Page Numbering on all pages ---
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(100);
            doc.text(isShort ? 'M/S ANI ENTERPRISE - PETTY CASH SHORT REPORT' : 'M/S ANI ENTERPRISE - PETTY CASH REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, isShort ? `Petty_Cash_Short_Report` : `Petty_Cash_Report`);
    } catch (err) {
        console.error("Error generating Patty Cash PDF report:", err);
        alert("Failed to generate PDF report: " + err.message);
    }
};

/**
 * Generates and downloads or previews a professional Bank Statement PDF.
 * Matches ANI Enterprise ERP corporate styling with header, account metadata,
 * financial summary cards, chronological ledger table with running balances, and signatures.
 * 
 * @param {Array} statementData - List of transaction records with runningBalance
 * @param {Object} meta - Account and report metadata (bankName, branch, accountNo, dates, openingBalance, closingBalance, etc.)
 */
export const generateBankStatementPDF = async (statementData = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'landscape',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 10;

        // Load company logo (same as Stock Report / P&L)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (no black border)
        doc.setTextColor(249, 115, 22); // Orange (#f97316)
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0); // fill only
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge (matching Stock Report)
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = "BANK ACCOUNT STATEMENT";
        const titleW = Math.max(84, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        // --- Metadata Box (Account & Statement Details) ---
        let infoY = y + 8.5;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 19;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const col1LabelX = margin + 4;
        const col1ValX = margin + 28;
        const col2LabelX = margin + (infoBoxWidth / 2) + 4;
        const col2ValX = margin + (infoBoxWidth / 2) + 32;

        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        // Row 1
        doc.setFont('helvetica', 'bold');
        doc.text("Bank Name:", col1LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta.bankName || 'All Banks / Consolidated', col1ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Statement Period:", col2LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        const periodStr = meta.dateRangeStr || (
            meta.startDate || meta.endDate
                ? `${meta.startDate ? formatDate(meta.startDate) : 'Start'} to ${meta.endDate ? formatDate(meta.endDate) : 'Present'}`
                : 'All Records'
        );
        doc.text(periodStr, col2ValX, infoY + 5);

        // Row 2
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Branch:", col1LabelX, infoY + 10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta.branch || 'All Branches', col1ValX, infoY + 10);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Currency:", col2LabelX, infoY + 10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("BDT (Taka)", col2ValX, infoY + 10);

        // Row 3
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Account No:", col1LabelX, infoY + 15);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        const accInfo = meta.accountNo
            ? `${meta.accountNo}${meta.accountName ? ` (${meta.accountName})` : ''}`
            : 'All Accounts';
        doc.text(accInfo, col1ValX, infoY + 15);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Statement Date:", col2LabelX, infoY + 15);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(formatDate(new Date().toISOString().split('T')[0]), col2ValX, infoY + 15);

        // --- Summary Cards Row (Opening, Inflow, Outflow, Closing) ---
        const cardY = infoY + infoBoxHeight + 3.5;
        const totalCards = 4;
        const cardGap = 2.5;
        const totalGaps = cardGap * (totalCards - 1);
        const cardWidth = (infoBoxWidth - totalGaps) / totalCards;
        const cardHeight = 14;

        const summaryItems = [
            {
                label: 'OPENING BALANCE',
                value: `TK ${(Number(meta.openingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [239, 246, 255],      // Light blue
                border: [191, 219, 254],
                text: [30, 64, 175]
            },
            {
                label: 'TOTAL DEPOSITS (+)',
                value: `TK ${(Number(meta.totalDeposits) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [240, 253, 244],      // Light green
                border: [187, 247, 208],
                text: [22, 101, 52]
            },
            {
                label: 'TOTAL WITHDRAWALS (-)',
                value: `TK ${(Number(meta.totalWithdrawals) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [255, 241, 242],      // Light rose
                border: [254, 205, 211],
                text: [159, 18, 57]
            },
            {
                label: 'CLOSING BALANCE',
                value: `TK ${(Number(meta.closingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [245, 243, 255],      // Light purple
                border: [221, 214, 254],
                text: [91, 33, 182]
            }
        ];

        summaryItems.forEach((card, idx) => {
            const cx = margin + idx * (cardWidth + cardGap);
            doc.setFillColor(...card.bg);
            doc.setDrawColor(...card.border);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            doc.setFontSize(6.8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(100, 116, 139);
            doc.text(card.label, cx + (cardWidth / 2), cardY + 4.5, { align: 'center' });

            doc.setFontSize(8.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...card.text);
            doc.text(card.value, cx + (cardWidth / 2), cardY + 10.5, { align: 'center' });
        });

        // --- Table Body Data ---
        const tableRows = [];

        // Baseline Opening Balance Row
        tableRows.push([
            { content: '-', styles: { halign: 'center', textColor: [0, 0, 0], fillColor: [245, 245, 245] } },
            { content: meta.startDate ? formatDate(meta.startDate) : (meta.openingBalanceDate ? formatDate(meta.openingBalanceDate) : '-'), styles: { halign: 'center', textColor: [0, 0, 0], fillColor: [245, 245, 245] } },
            { content: 'OPENING BALANCE FORWARD', colSpan: 3, styles: { fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            { content: '-', styles: { halign: 'right', textColor: [0, 0, 0], fillColor: [245, 245, 245] } },
            { content: '-', styles: { halign: 'right', textColor: [0, 0, 0], fillColor: [245, 245, 245] } },
            {
                content: (Number(meta.openingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            }
        ]);

        // Transaction Rows
        statementData.forEach((tx, index) => {
            const isDeposit = tx.type === 'deposit';
            const depStr = isDeposit && tx.amount > 0
                ? tx.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '-';
            const withStr = !isDeposit && tx.amount > 0
                ? tx.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '-';
            const balStr = (Number(tx.runningBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            const particulars = [
                tx.sourceModule ? `[${tx.sourceModule}]` : '',
                tx.partyOrPerson ? (isDeposit ? `From: ${tx.partyOrPerson}` : `To: ${tx.partyOrPerson}`) : '',
                tx.remarks ? `Note: ${tx.remarks}` : ''
            ].filter(Boolean).join(' | ') || (isDeposit ? 'Deposit Entry' : 'Withdrawal Entry');

            tableRows.push([
                { content: String(index + 1), styles: { halign: 'center' } },
                { content: formatDate(tx.date), styles: { halign: 'center' } },
                { content: tx.typeName || (isDeposit ? 'Deposit' : 'Withdrawal'), styles: { halign: 'left', fontStyle: 'bold' } },
                { content: tx.referenceNo || '-', styles: { halign: 'center' } },
                { content: particulars, styles: { halign: 'left' } },
                { content: depStr, styles: { halign: 'right', fontStyle: isDeposit ? 'bold' : 'normal' } },
                { content: withStr, styles: { halign: 'right', fontStyle: !isDeposit ? 'bold' : 'normal' } },
                { content: balStr, styles: { halign: 'right', fontStyle: 'bold' } }
            ]);
        });

        // Grand Total Summary Row
        tableRows.push([
            { content: 'TOTALS / CLOSING', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            {
                content: (Number(meta.totalDeposits) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            },
            {
                content: (Number(meta.totalWithdrawals) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            },
            {
                content: (Number(meta.closingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            }
        ]);

        autoTable(doc, {
            startY: cardY + cardHeight + 4.5,
            head: [['SL', 'Date', 'Type / Method', 'Ref No', 'Particulars / Remarks', 'Deposit (+)', 'Withdrawal (-)', 'Balance (TK)']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 8.5,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 8.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 10, halign: 'center' },  // SL
                1: { cellWidth: 22, halign: 'center' },  // Date
                2: { cellWidth: 32, halign: 'left' },    // Type / Method
                3: { cellWidth: 26, halign: 'center' },  // Ref No
                4: { cellWidth: 101, halign: 'left' },   // Particulars / Remarks
                5: { cellWidth: 28, halign: 'right' },   // Deposit
                6: { cellWidth: 28, halign: 'right' },   // Withdrawal
                7: { cellWidth: 30, halign: 'right' }    // Balance
            },
            margin: { left: margin, right: margin }
        });

        // --- Signatures ---
        let sigY = doc.lastAutoTable.finalY + 28;
        if (sigY + 20 > pageHeight) {
            doc.addPage();
            sigY = 32;
        }

        const sigWidth = 50;
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.4);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(55, 65, 81);
        doc.setLineDashPattern([], 0);
        doc.text("Prepared By", margin + (sigWidth / 2), sigY + 4.5, { align: 'center' });
        doc.text("Verified By", pageWidth / 2, sigY + 4.5, { align: 'center' });
        doc.text("Authorized Signature", pageWidth - margin - (sigWidth / 2), sigY + 4.5, { align: 'center' });

        // --- Page Numbering on all pages ---
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - BANK ACCOUNT STATEMENT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        const bName = meta?.accountName || meta?.bankName || 'Account';
        openPdfDocument(doc, `Bank_Statement_${bName}`);
    } catch (err) {
        console.error("Error generating Bank Statement PDF:", err);
        alert("Failed to generate PDF statement: " + err.message);
    }
};

export const generatePurchaseReportPDF = async (purchases = [], filters = {}, dateStr = '', purchaseReceivesList = []) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDateStr = (d) => {
            if (!d) return '-';
            const parts = d.split('-');
            if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return '-';
            return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 9;

        // Load company logo (identical to Stock Report)
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (identical to Stock Report & P&L) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // 1. Subtle drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // 2. Main text: Clean orange fill (#f97316)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge (identical to Stock Report)
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - 45, y, 90, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text("PURCHASE REPORT", pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill in center
        const printDate = dateStr || formatDateStr(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate)} — ${formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.companyName || filters?.supplierName) filterParts.push(`Supplier: ${filters.companyName || filters.supplierName}`);
        if (filters?.warehouse && filters.warehouse !== 'All') filterParts.push(`Warehouse: ${filters.warehouse}`);
        if (filters?.productName) filterParts.push(`Product: ${filters.productName}`);
        if (filters?.brand) filterParts.push(`Brand: ${filters.brand}`);
        const filterText = filterParts.join('   |   ');

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2 - 40);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${printDate}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // Left Side: Total Records
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text(`Total Records: ${purchases.length}`, margin, y + 4.2);

        let yPos = y + 8;

        const tableRows = [];
        let grandTotalQty = 0;
        let grandTotalRemainingQty = 0;
        let grandTotalAmount = 0;
        let grandTotalPaid = 0;
        let grandTotalDue = 0;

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
                        const rFormatted = (parseFloat(be.rate) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                        if (!rateLines.includes(rFormatted)) {
                            rateLines.push(rFormatted);
                        }
                    }
                });
            });

            const tot = parseFloat(p.totalAmount) || 0;
            const paid = parseFloat(p.paidAmount) || 0;
            const due = parseFloat(p.dueAmount) || 0;
            const rem = calculatePurchaseRemainingQty(p, purchaseReceivesList).remainingQty;

            grandTotalQty += pQty;
            grandTotalRemainingQty += rem;
            grandTotalAmount += tot;
            grandTotalPaid += paid;
            grandTotalDue += due;

            tableRows.push([
                idx + 1,
                formatDateStr(p.date),
                p.purchaseNo || '—',
                p.companyName || p.supplierName || '—',
                p.warehouse || 'HILI',
                prodList.length > 0 ? prodList.join(', ') : '—',
                brandList.length > 0 ? brandList.join(', ') : '—',
                pQty > 0 ? `${Math.round(pQty).toLocaleString('en-US')} kg` : '—',
                rem > 0 ? `${Math.round(rem).toLocaleString('en-US')} kg` : '0 kg',
                rateLines.length > 0 ? rateLines.join(', ') : '—',
                tot > 0 ? Math.round(tot).toLocaleString('en-IN') : '0'
            ]);
        });

        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 7, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: `${Math.round(grandTotalQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: `${Math.round(grandTotalRemainingQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: '', styles: { fillColor: [240, 240, 240] } },
            { content: Math.round(grandTotalAmount).toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
        ]);

        // --- Purchase Details Table (starts right under filter info, matching Stock Report) ---
        autoTable(doc, {
            startY: yPos,
            head: [['SL', 'DATE', 'PURCHASE NO', 'SUPPLIER / COMPANY', 'WAREHOUSE', 'PRODUCT', 'BRAND', 'QTY (KG)', 'REMAIN QTY', 'PRICE', 'TOTAL AMOUNT']],
            body: tableRows,
            theme: 'plain',
            styles: {
                fontSize: 9,
                cellPadding: { top: 1.8, bottom: 1.8, left: 1.2, right: 1.2 },
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0],
                valign: 'middle',
                overflow: 'linebreak'
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                lineWidth: 0.1,
                fontSize: 8.5,
                cellPadding: { top: 2, bottom: 2, left: 0.8, right: 0.8 },
                overflow: 'visible'
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 9 },
                1: { halign: 'center', cellWidth: 20 },
                2: { halign: 'center', cellWidth: 26 },
                3: { halign: 'left', cellWidth: 46 },
                4: { halign: 'center', cellWidth: 22 },
                5: { halign: 'left', cellWidth: 32 },
                6: { halign: 'left', cellWidth: 24 },
                7: { halign: 'right', cellWidth: 23 },
                8: { halign: 'right', cellWidth: 23 },
                9: { halign: 'right', cellWidth: 16 },
                10: { halign: 'right', cellWidth: 38 }
            },
            margin: { left: margin, right: margin },
            didParseCell: (data) => {
                if (data.row.section === 'body') {
                    if (data.row.index === tableRows.length - 1) {
                        data.row.pageBreak = 'avoid';
                    }
                }
            }
        });

        // --- Summary Cards Section below the table (matching Stock Report 2-tier design) ---
        let cardY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : yPos) + 6;
        const numCards = 4;
        const cardGap = 4;
        const totalCardGaps = cardGap * (numCards - 1);
        const cardWidth = (pageWidth - (margin * 2) - totalCardGaps) / numCards;
        const cardHeight = 15;

        // If not enough room for cards + signature, push to new page
        if (cardY + cardHeight + 25 > pageHeight - 10) {
            doc.addPage();
            cardY = 20;
        }

        const pdfSummaryCards = [
            {
                title: 'TOTAL PURCHASES',
                sub: `RECORDS: ${purchases.length}`,
                value: `TK ${Math.round(grandTotalAmount).toLocaleString('en-IN')}`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [15, 23, 42]
            },
            {
                title: 'TOTAL QUANTITY',
                sub: 'TOTAL WEIGHT',
                value: `${Math.round(grandTotalQty).toLocaleString('en-US')} kg`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [15, 23, 42]
            },
            {
                title: 'RECEIVED QUANTITY',
                sub: 'IN-HOUSE RECEIVED',
                value: `${Math.round(Math.max(0, grandTotalQty - grandTotalRemainingQty)).toLocaleString('en-US')} kg`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [22, 101, 52],
                subColor: [71, 85, 105],
                valColor: [22, 101, 52]
            },
            {
                title: 'REMAINING QUANTITY',
                sub: 'PENDING IN-HOUSE',
                value: `${Math.round(grandTotalRemainingQty).toLocaleString('en-US')} kg`,
                bg: [255, 255, 255],
                border: [249, 115, 22],
                titleColor: [234, 88, 12],
                subColor: [71, 85, 105],
                valColor: [234, 88, 12]
            }
        ];

        pdfSummaryCards.forEach((c, i) => {
            const cx = margin + i * (cardWidth + cardGap);
            doc.setFillColor(...c.bg);
            doc.setDrawColor(...c.border);
            doc.setLineWidth(c.border[0] === 249 ? 0.5 : 0.2);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            // Title
            doc.setFontSize(6.8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.titleColor);
            doc.text(c.title, cx + (cardWidth / 2), cardY + 3.8, { align: 'center' });

            // Subtext
            doc.setFontSize(6.2);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...c.subColor);
            doc.text(c.sub, cx + (cardWidth / 2), cardY + 7.0, { align: 'center' });

            // Divider inside card
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.1);
            doc.line(cx + 4, cardY + 8.5, cx + cardWidth - 4, cardY + 8.5);

            // Primary Value
            doc.setFontSize(9.0);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.valColor);
            doc.text(c.value, cx + (cardWidth / 2), cardY + 13.0, { align: 'center' });
        });

        // --- Signature Section (identical to Stock Report) ---
        let sigY = cardY + cardHeight + 14;
        if (sigY + 12 > pageHeight - 10) {
            doc.addPage();
            sigY = 25;
        }
        const sigWidth = 50;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - PURCHASE REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Purchase_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (err) {
        console.error("Error generating Purchase Report PDF:", err);
        alert("Failed to generate Purchase Report PDF: " + err.message);
    }
};

export const generatePurchaseReceiveReportPDF = async (purchaseReceives = [], filters = {}, dateStr = '') => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDateStr = (d) => {
            if (!d) return '-';
            const parts = d.split('-');
            if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return '-';
            return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 9;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        doc.setTextColor(249, 115, 22);
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(51, 51, 51);
        const contactX = pageWidth - margin;
        doc.text("766, H.M Tower, Level-06", contactX, margin + 4, { align: 'right' });
        doc.text("Borogola, Bogura-5800, Bangladesh", contactX, margin + 8, { align: 'right' });
        doc.text("Tel: +8802588813057", contactX, margin + 12, { align: 'right' });
        doc.text("Email: anienterprise051@gmail.com", contactX, margin + 16, { align: 'right' });

        // Decorative dividing line
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.8);
        doc.line(margin, margin + 20, pageWidth - margin, margin + 20);

        // Center Title Badge
        const titleText = "PURCHASE RECEIVE REPORT";
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        const badgeW = doc.getTextWidth(titleText) + 20;
        const badgeH = 7;
        const badgeX = (pageWidth / 2) - (badgeW / 2);
        const badgeY = margin + 20 - (badgeH / 2);

        doc.setFillColor(249, 115, 22);
        doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 1.5, 1.5, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, badgeY + 4.8, { align: 'center' });

        // Metadata / Active Filter info bar
        const y = margin + 27;
        const printDate = dateStr || formatDate(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate)} — ${formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.companyName || filters?.supplierName) filterParts.push(`Supplier: ${filters.companyName || filters.supplierName}`);
        if (filters?.warehouse && filters.warehouse !== 'All' && filters.warehouse !== 'All Warehouses') filterParts.push(`Warehouse: ${filters.warehouse}`);
        if (filters?.productName) filterParts.push(`Product: ${filters.productName}`);
        if (filters?.brand) filterParts.push(`Brand: ${filters.brand}`);
        const filterText = filterParts.join('   |   ');

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2 - 40);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right Side: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${printDate}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // Left Side: Total Records
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text(`Total Records: ${purchaseReceives.length}`, margin, y + 4.2);

        let yPos = y + 8;

        const tableRows = [];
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
                        const rFormatted = (parseFloat(be.rate) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

            tableRows.push([
                idx + 1,
                formatDateStr(p.date),
                p.purchaseReceiveNo || p.purchaseNo || '—',
                p.companyName || p.supplierName || '—',
                p.warehouse || 'HILI',
                prodList.length > 0 ? prodList.join(', ') : '—',
                brandList.length > 0 ? brandList.join(', ') : '—',
                pArrivalQty > 0 ? `${Math.round(pArrivalQty).toLocaleString('en-US')} kg` : '—',
                pSwpQty > 0 ? `${Math.round(pSwpQty).toLocaleString('en-US')} kg` : '0 kg',
                pInHouseQty > 0 ? `${Math.round(pInHouseQty).toLocaleString('en-US')} kg` : '0 kg',
                rateLines.length > 0 ? rateLines.join(', ') : '—',
                tot > 0 ? Math.round(tot).toLocaleString('en-IN') : '0'
            ]);
        });

        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 7, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: `${Math.round(grandTotalArrivalQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: `${Math.round(grandTotalSwpQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: `${Math.round(grandTotalInHouseQty).toLocaleString('en-US')} kg`, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: '—', styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
            { content: Math.round(grandTotalAmount).toLocaleString('en-IN'), styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } }
        ]);

        autoTable(doc, {
            startY: yPos,
            head: [[
                'SL', 'DATE', 'RECEIPT NO', 'SUPPLIER / COMPANY', 'WAREHOUSE', 'PRODUCT', 'BRAND',
                'ARRIVAL QTY', 'SWP QTY', 'INHOUSE QTY', 'PRICE', 'TOTAL AMOUNT'
            ]],
            body: tableRows,
            theme: 'plain',
            styles: {
                font: 'helvetica',
                fontSize: 9,
                cellPadding: 1.5,
                textColor: [30, 41, 59],
                lineWidth: 0.2,
                lineColor: [51, 65, 85],
                valign: 'middle',
                overflow: 'ellipsize'
            },
            headStyles: {
                fillColor: [248, 250, 252],
                textColor: [15, 23, 42],
                fontStyle: 'bold',
                fontSize: 8.5,
                halign: 'center',
                valign: 'middle',
                lineWidth: 0.2,
                lineColor: [51, 65, 85],
                overflow: 'visible'
            },
            columnStyles: {
                0: { cellWidth: 9, halign: 'center' },
                1: { cellWidth: 20, halign: 'center' },
                2: { cellWidth: 26, halign: 'center', fontStyle: 'bold', textColor: [37, 99, 235] },
                3: { cellWidth: 44, halign: 'left', fontStyle: 'bold' },
                4: { cellWidth: 22, halign: 'center' },
                5: { cellWidth: 30, halign: 'left' },
                6: { cellWidth: 22, halign: 'left' },
                7: { cellWidth: 23, halign: 'right', fontStyle: 'bold', textColor: [37, 99, 235] },
                8: { cellWidth: 21, halign: 'right', fontStyle: 'bold', textColor: [225, 29, 72] },
                9: { cellWidth: 23, halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105] },
                10: { cellWidth: 15, halign: 'right' },
                11: { cellWidth: 24, halign: 'right', fontStyle: 'bold' }
            },
            margin: { left: margin, right: margin, bottom: 28 },
            pageBreak: 'auto',
            showHead: 'everyPage'
        });

        let finalY = doc.lastAutoTable.finalY + 6;

        // Bottom Summary Cards
        if (finalY + 45 > pageHeight - margin) {
            doc.addPage();
            finalY = margin + 10;
        }

        const cardGap = 4;
        const totalCardsWidth = pageWidth - (margin * 2);
        const cardWidth = (totalCardsWidth - (cardGap * 3)) / 4;
        const cardHeight = 22;

        const summaryCardsData = [
            {
                title: 'TOTAL PURCHASE RECEIVES',
                sub: `RECORDS: ${purchaseReceives.length}`,
                val: `TK ${Math.round(grandTotalAmount).toLocaleString('en-IN')}`,
                color: [30, 41, 59]
            },
            {
                title: 'ARRIVAL QUANTITY',
                sub: 'TOTAL ARRIVAL',
                val: `${Math.round(grandTotalArrivalQty).toLocaleString('en-US')} kg`,
                color: [37, 99, 235]
            },
            {
                title: 'SWEEPED QUANTITY',
                sub: 'TOTAL SWEEPED',
                val: `${Math.round(grandTotalSwpQty).toLocaleString('en-US')} kg`,
                color: [225, 29, 72]
            },
            {
                title: 'IN-HOUSE QUANTITY',
                sub: 'TOTAL IN-HOUSE',
                val: `${Math.round(grandTotalInHouseQty).toLocaleString('en-US')} kg`,
                color: [5, 150, 105]
            }
        ];

        summaryCardsData.forEach((c, i) => {
            const cx = margin + (i * (cardWidth + cardGap));
            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, finalY, cardWidth, cardHeight, 2, 2, 'FD');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.5);
            doc.setTextColor(100, 116, 139);
            doc.text(c.title, cx + (cardWidth / 2), finalY + 4.5, { align: 'center' });

            doc.setFontSize(6.5);
            doc.setTextColor(71, 85, 105);
            doc.text(c.sub, cx + (cardWidth / 2), finalY + 8.5, { align: 'center' });

            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.2);
            doc.line(cx + 4, finalY + 11, cx + cardWidth - 4, finalY + 11);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(c.color[0], c.color[1], c.color[2]);
            doc.text(c.val, cx + (cardWidth / 2), finalY + 17.5, { align: 'center' });
        });

        // Signatures
        let sigY = finalY + cardHeight + 14;
        if (sigY + 15 > pageHeight - margin) {
            doc.addPage();
            sigY = margin + 25;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85);

        const sigWidth = 45;
        const sigGap = (pageWidth - margin * 2 - sigWidth * 3) / 2;

        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.3);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - PURCHASE RECEIVE REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Purchase_Receive_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (err) {
        console.error("Error generating Purchase Receive Report PDF:", err);
        alert("Failed to generate Purchase Receive Report PDF: " + err.message);
    }
};

export const generatePurchaseDealReportPDF = async (deals = [], filters = {}, dateStr = '', reportType = 'deal_wise', costOfGoodsList = [], stockList = []) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDateStr = (d) => {
            if (!d) return '-';
            const parts = d.split('-');
            if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return '-';
            return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
        };

        const resolveLcNo = (r, deal, cogList = []) => {
            if (!r) return '';
            if (r.lcNo) return String(r.lcNo).trim();
            if (r.lcNumber) return String(r.lcNumber).trim();
            if (r.lc) return String(r.lc).trim();

            if (deal) {
                if (deal.lcNo) return String(deal.lcNo).trim();
                if (deal.lcNumber) return String(deal.lcNumber).trim();
                if (deal.lc) return String(deal.lc).trim();
            }

            if (Array.isArray(cogList) && cogList.length > 0) {
                const recId = String(r._id || '').trim();
                const recReceiveId = String(r.receiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                const recInvoice = String(r.invoiceNo || '').trim().toLowerCase();
                const recProduct = String(r.product || r.productName || deal?.productName || '').trim().toLowerCase();

                const matched = cogList.find(cog => {
                    const cogDrId = String(cog.dealReceiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    const cogDrRef = String(cog.dealReceiveRefId || '').trim();
                    if (recReceiveId && cogDrId && cogDrId === recReceiveId) return true;
                    if (recId && cogDrRef && cogDrRef === recId) return true;
                    if (recId && cogDrId && cogDrId === recId) return true;
                    return false;
                }) || (recInvoice ? cogList.find(cog => {
                    const cogInv = String(cog.invoiceNo || '').trim().toLowerCase();
                    const cogProd = String(cog.product || '').trim().toLowerCase();
                    return cogInv && cogInv === recInvoice && (!recProduct || !cogProd || recProduct === cogProd);
                }) : null);

                if (matched && matched.lcNo) return String(matched.lcNo).trim();
            }

            return '';
        };

        const resolveLcReceiveInfo = (r, deal, cogList = [], stList = []) => {
            if (!r) return { lcReceiveDate: null, status: 'Not Received', lcNo: '' };

            const recReceiveId = String(r.receiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const recId = String(r._id || '').trim();
            const recInvoice = String(r.invoiceNo || '').trim().toLowerCase();
            const recProduct = String(r.product || r.productName || deal?.productName || '').trim().toLowerCase();
            const recBrand = String(r.brand || deal?.brand || '').trim().toLowerCase();
            const recSupplier = String(r.supplier || r.supplierName || deal?.supplierName || '').trim().toLowerCase();
            const targetTruck = String(r.truckNo || '').trim().toLowerCase();

            const matchedCog = (cogList || []).find(cog => {
                const cogDrId = String(cog.dealReceiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                const cogDrRef = String(cog.dealReceiveRefId || '').trim();
                if (recReceiveId && cogDrId && cogDrId === recReceiveId) return true;
                if (recId && cogDrRef && cogDrRef === recId) return true;
                if (recId && cogDrId && cogDrId === recId) return true;
                return false;
            }) || (recInvoice ? (cogList || []).find(cog => {
                const cogInv = String(cog.invoiceNo || '').trim().toLowerCase();
                const cogProd = String(cog.product || '').trim().toLowerCase();
                const cogBrand = String(cog.brand || '').trim().toLowerCase();
                const cogSupp = String(cog.supplier || cog.supplierName || '').trim().toLowerCase();
                return cogInv && cogInv === recInvoice &&
                    (!recProduct || !cogProd || recProduct === cogProd) &&
                    (!recBrand || !cogBrand || recBrand === cogBrand) &&
                    (!recSupplier || !cogSupp || recSupplier === cogSupp);
            }) : null);

            const baseLcNo = (matchedCog && matchedCog.lcNo) || r.lcNo || r.lcNumber || r.lc || deal?.lcNo || deal?.lcNumber || deal?.lc || '';

            let matchedStock = null;
            if (Array.isArray(stList) && stList.length > 0) {
                const cogIdStr = String(matchedCog?._id || '');
                const targetLc = String(matchedCog?.lcNo || baseLcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                const targetInv = String(matchedCog?.invoiceNo || r.invoiceNo || '').trim().toLowerCase();
                const targetProd = String(matchedCog?.product || recProduct || '').trim().toLowerCase();
                const targetBrand = String(matchedCog?.brand || recBrand || '').trim().toLowerCase();

                matchedStock = stList.find(st => {
                    const stLc = String(st.lcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    if (cogIdStr && st.matchedCogId && String(st.matchedCogId) === cogIdStr && (!targetLc || !stLc || targetLc === stLc)) return true;
                    const stInv = String(st.invoiceNo || '').trim().toLowerCase();
                    const stProd = String(st.productName || st.product || '').trim().toLowerCase();
                    const stBrand = String(st.brand || '').trim().toLowerCase();

                    const lcMatches = targetLc && stLc && targetLc === stLc;
                    const invMatches = targetInv && stInv && targetInv === stInv;
                    if (lcMatches && invMatches) {
                        const prodMatches = !targetProd || !stProd || targetProd === stProd;
                        const brandMatches = !targetBrand || !stBrand || targetBrand === stBrand;
                        return prodMatches && brandMatches;
                    }
                    return false;
                }) || (!targetLc && targetInv ? stList.find(st => {
                    const stInv = String(st.invoiceNo || '').trim().toLowerCase();
                    const stProd = String(st.productName || st.product || '').trim().toLowerCase();
                    const stBrand = String(st.brand || '').trim().toLowerCase();
                    if (stInv && stInv === targetInv) {
                        const prodMatches = !targetProd || !stProd || targetProd === stProd;
                        const brandMatches = !targetBrand || !stBrand || targetBrand === stBrand;
                        return prodMatches && brandMatches;
                    }
                    return false;
                }) : null) || (targetLc ? stList.find(st => {
                    const stLc = String(st.lcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    const stTruck = String(st.truckNo || '').trim().toLowerCase();
                    return stLc && targetLc === stLc && targetTruck && stTruck && targetTruck === stTruck;
                }) : null);
            }

            if (!matchedStock) {
                return {
                    lcReceiveDate: null,
                    status: 'Not Received',
                    lcNo: baseLcNo
                };
            }

            const lcReceiveDate = matchedStock.date || matchedStock.receivedDate || (Array.isArray(matchedStock.entries) ? matchedStock.entries[0]?.date : null) || null;
            const rawStatus = matchedStock.status || (Array.isArray(matchedStock.entries) ? matchedStock.entries[0]?.status : null) || 'Received';
            const s = String(rawStatus).toLowerCase();
            let displayStatus = 'Received';
            if (s.includes('pending') || s.includes('request')) {
                displayStatus = 'Pending';
            } else if (s.includes('reject')) {
                displayStatus = 'Rejected';
            } else if (s.includes('stock') || s.includes('accept') || s.includes('received')) {
                displayStatus = 'Received';
            } else {
                displayStatus = rawStatus;
            }

            return {
                lcReceiveDate,
                status: displayStatus,
                lcNo: matchedStock.lcNo || baseLcNo || ''
            };
        };

        const formatLcLast6 = (val) => {
            if (!val) return '—';
            const str = String(val).trim();
            if (!str) return '—';
            return str.length > 6 ? str.slice(-6) : str;
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 9;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (ANI ENTERPRISE & Address) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind title
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: orange fill (#f97316)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        const badgeTitle = reportType === 'deal_wise' ? "PURCHASE DEAL WISE REPORT" : "PURCHASE DEAL REPORT";
        const badgeWidth = reportType === 'deal_wise' ? 104 : 96;
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - (badgeWidth / 2), y, badgeWidth, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(badgeTitle, pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill in center
        const printDate = dateStr || formatDateStr(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDate(filters?.startDate) === '-' ? 'Start' : formatDate(filters?.startDate)} — ${formatDate(filters?.endDate) === '-' ? 'Present' : formatDate(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.supplier || filters?.supplierName) filterParts.push(`Supplier: ${filters.supplier || filters.supplierName}`);
        if (filters?.product || filters?.productName) filterParts.push(`Product: ${filters.product || filters.productName}`);
        if (filters?.brand) filterParts.push(`Brand: ${filters.brand}`);
        if (filters?.status && filters.status !== 'All') filterParts.push(`Status: ${filters.status}`);
        const filterText = filterParts.join('   |   ');

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        const filterTW = doc.getTextWidth(filterText);
        const pillW = Math.min(filterTW + 12, pageWidth - margin * 2 - 40);
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect((pageWidth / 2) - (pillW / 2), y, pillW, 6, 1.5, 1.5, 'FD');
        doc.setTextColor(30, 41, 59);
        doc.text(filterText, pageWidth / 2, y + 4.2, { align: 'center' });

        // Right: Printed on
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed: ${printDate}`, pageWidth - margin, y + 4.2, { align: 'right' });

        // Left: Total Records
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text(`Total Records: ${deals.length}`, margin, y + 4.2);

        let yPos = y + 8;

        let grandTotalPurQty = 0;
        let grandTotalRecvQty = 0;
        let grandTotalRemQty = 0;

        const sorted = [...deals].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

        if (reportType === 'deal_wise') {
            let currentY = yPos;
            sorted.forEach((d, dIdx) => {
                const purId = String(d.purchaseId || '').replace(/-/g, '') || '—';
                const purQty = parseFloat(d.qty || d._totalQty || 0);
                const recvQty = parseFloat(d.receivedQty ?? d._totalReceived ?? 0);
                const remQty = parseFloat(d.remainingQty ?? d._remaining ?? Math.max(0, purQty - recvQty));
                const unit = d.uom === 'Truck' ? (purQty === 1 ? 'Truck' : 'Trucks') : 'KG';
                const recvUnit = d.uom === 'Truck' ? (recvQty === 1 ? 'Truck' : 'Trucks') : 'KG';
                const remUnit = d.uom === 'Truck' ? (remQty === 1 ? 'Truck' : 'Trucks') : 'KG';

                grandTotalPurQty += purQty;
                grandTotalRecvQty += recvQty;
                grandTotalRemQty += remQty;

                let statusStr = 'Active';
                if (purQty > 0 && remQty <= 0.001) statusStr = 'Completed';
                else if (purQty > 0 && recvQty > 0 && remQty > 0.001) statusStr = 'Not Completed';

                const receives = d._relatedReceives || d.receives || [];
                const dealTotalNetBill = receives.reduce((sum, r) => sum + (parseFloat(r.netBill !== undefined && r.netBill !== '' ? r.netBill : r.totalBill) || 0), 0);

                if (currentY + 36 > pageHeight - margin) {
                    doc.addPage();
                    currentY = margin + 10;
                }

                const subTableRows = [];
                if (receives.length > 0) {
                    receives.forEach((r, rIdx) => {
                        const isTruck = d.uom === 'Truck' || d._isTruck;
                        const rTrucks = parseFloat(r.trucks) || (Array.isArray(r.truckNumbers) && r.truckNumbers.length ? r.truckNumbers.length : 1);
                        const rQtyStr = isTruck ? `${rTrucks} ${rTrucks === 1 ? 'Truck' : 'Trucks'}` : `${Math.round(parseFloat(r.quantity || r.receiveQty) || 0).toLocaleString('en-US')} KG`;
                        const truckStr = Array.isArray(r.truckNumbers) && r.truckNumbers.length > 0
                            ? r.truckNumbers.filter(Boolean).join(', ')
                            : (r.truckNo || '—');
                        const rawLc = resolveLcNo(r, d, costOfGoodsList);
                        const lcStr = formatLcLast6(rawLc);
                        const netBillVal = parseFloat(r.netBill !== undefined && r.netBill !== '' ? r.netBill : r.totalBill) || 0;
                        const netBillStr = netBillVal > 0 ? `Rs ${Math.round(netBillVal).toLocaleString('en-IN')}` : '—';
                        const dollarRateStr = r.dollarRateBdt ? `Tk ${Number(r.dollarRateBdt).toFixed(2)}` : '—';
                        const costStr = r.costingKg ? `Tk ${Number(r.costingKg).toFixed(2)}` : '—';
                        const lcInfo = resolveLcReceiveInfo(r, d, costOfGoodsList, stockList);
                        const lcRecDateStr = lcInfo.lcReceiveDate ? formatDateStr(lcInfo.lcReceiveDate) : '—';
                        let receiveStatusStr = 'Not Received';
                        if (lcInfo.status) {
                            const s = String(lcInfo.status).toLowerCase();
                            if (s.includes('stock') || s.includes('accept') || s === 'received') {
                                receiveStatusStr = 'Received';
                            } else if (s.includes('pending') || s.includes('request')) {
                                receiveStatusStr = 'Pending';
                            } else {
                                receiveStatusStr = 'Not Received';
                            }
                        }

                        subTableRows.push([
                            rIdx + 1,
                            formatDateStr(r.date),
                            r.invoiceNo || '—',
                            truckStr,
                            rQtyStr,
                            netBillStr,
                            dollarRateStr,
                            costStr,
                            lcRecDateStr,
                            lcStr,
                            receiveStatusStr
                        ]);
                    });

                    subTableRows.push([
                        { content: 'DEAL RECEIVE SUBTOTAL', colSpan: 4, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                        { content: `${recvQty} ${recvUnit}`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                        { content: dealTotalNetBill > 0 ? `Rs ${Math.round(dealTotalNetBill).toLocaleString('en-IN')}` : '—', styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                        { content: '', colSpan: 5, styles: { fillColor: [240, 240, 240] } }
                    ]);
                } else {
                    subTableRows.push([
                        { content: 'No receive records entered for this deal yet.', colSpan: 11, styles: { halign: 'center', fontStyle: 'italic', textColor: [120, 120, 120] } }
                    ]);
                }

                // 1. Deal Master Header Table (Combined Header Top & Value Bottom in a single cell row)
                autoTable(doc, {
                    startY: currentY,
                    body: [[
                        `SL\n${dIdx + 1}`,
                        `Deal Date\n${formatDateStr(d.date)}`,
                        `Pur. ID\n${purId}`,
                        `Supplier\n${d.supplierName || d.supplier || '—'}`,
                        `Product\n${(d.productName || d.product || '—').toUpperCase()}`,
                        `Brand\n${d.brand || '—'}`,
                        `Pur. Rate / KG\n${d.rate ? `Tk ${Number(d.rate).toLocaleString('en-IN')}` : '—'}`,
                        `Pur. Truck / KG\n${purQty} ${unit}`,
                        `Receive Truck / KG\n${recvQty} ${recvUnit}`,
                        `Remaining\n${remQty} ${remUnit}`,
                        `Status\n${statusStr}`
                    ]],
                    theme: 'plain',
                    styles: {
                        fontSize: 7.2,
                        cellPadding: { top: 1.8, bottom: 1.8, left: 1, right: 1 },
                        lineColor: [0, 0, 0],
                        lineWidth: { top: 0.1, bottom: 0.1, left: 0, right: 0 },
                        textColor: [0, 0, 0],
                        valign: 'middle',
                        fillColor: [240, 245, 255],
                        fontStyle: 'bold'
                    },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 10, lineWidth: { top: 0.1, bottom: 0.1, left: 0.1, right: 0 } },
                        1: { halign: 'center', cellWidth: 26 },
                        2: { halign: 'center', cellWidth: 26 },
                        3: { halign: 'left', cellWidth: 41 },
                        4: { halign: 'left', cellWidth: 28 },
                        5: { halign: 'left', cellWidth: 22 },
                        6: { halign: 'center', cellWidth: 23 },
                        7: { halign: 'center', cellWidth: 25 },
                        8: { halign: 'center', cellWidth: 30 },
                        9: { halign: 'center', cellWidth: 24 },
                        10: { halign: 'center', cellWidth: 24, lineWidth: { top: 0.1, bottom: 0.1, left: 0, right: 0.1 } }
                    },
                    margin: { left: margin, right: margin }
                });

                const subStartY = doc.lastAutoTable.finalY;

                // 2. Receive Entries Sub-Table
                autoTable(doc, {
                    startY: subStartY,
                    head: [
                        ['SL', 'Deal Receive Date', 'Invoice No', 'Truck No / Vehicle', 'Received Qty', 'Net Bill', 'Dollar Rate BDT', 'Costing / KG', 'LC Rec. Date', 'LC No', 'Status']
                    ],
                    body: subTableRows,
                    theme: 'plain',
                    styles: {
                        fontSize: 7.8,
                        cellPadding: { top: 1.5, bottom: 1.5, left: 1, right: 1 },
                        lineColor: [0, 0, 0],
                        lineWidth: 0.1,
                        textColor: [0, 0, 0],
                        valign: 'middle',
                        overflow: 'linebreak'
                    },
                    headStyles: {
                        fillColor: [248, 250, 252],
                        textColor: [51, 65, 85],
                        fontStyle: 'bold',
                        halign: 'center',
                        lineWidth: 0.1,
                        fontSize: 7.2,
                        cellPadding: { top: 1.8, bottom: 1.8, left: 0.8, right: 0.8 }
                    },
                    columnStyles: {
                        0: { halign: 'center', cellWidth: 10 },
                        1: { halign: 'center', cellWidth: 26 },
                        2: { halign: 'center', cellWidth: 24 },
                        3: { halign: 'left', cellWidth: 43 },
                        4: { halign: 'center', cellWidth: 24 },
                        5: { halign: 'right', cellWidth: 28 },
                        6: { halign: 'right', cellWidth: 26 },
                        7: { halign: 'right', cellWidth: 24 },
                        8: { halign: 'center', cellWidth: 24 },
                        9: { halign: 'center', cellWidth: 26 },
                        10: { halign: 'center', cellWidth: 24 }
                    },
                    margin: { left: margin, right: margin }
                });

                currentY = doc.lastAutoTable.finalY + 5;
            });
        } else {
            const tableRows = [];

            sorted.forEach((d, idx) => {
                const purId = String(d.purchaseId || '').replace(/-/g, '') || '—';
                const purQty = parseFloat(d.qty || d._totalQty || 0);
                const recvQty = parseFloat(d.receivedQty ?? d._totalReceived ?? 0);
                const remQty = parseFloat(d.remainingQty ?? d._remaining ?? Math.max(0, purQty - recvQty));
                const unit = d.uom === 'Truck' ? (purQty === 1 ? 'Truck' : 'Trucks') : 'KG';
                const recvUnit = d.uom === 'Truck' ? (recvQty === 1 ? 'Truck' : 'Trucks') : 'KG';
                const remUnit = d.uom === 'Truck' ? (remQty === 1 ? 'Truck' : 'Trucks') : 'KG';

                grandTotalPurQty += purQty;
                grandTotalRecvQty += recvQty;
                grandTotalRemQty += remQty;

                let statusStr = 'Active';
                if (purQty > 0 && remQty <= 0.001) statusStr = 'Completed';
                else if (purQty > 0 && recvQty > 0 && remQty > 0.001) statusStr = 'Not Completed';

                tableRows.push([
                    idx + 1,
                    formatDateStr(d.date),
                    purId,
                    d.supplierName || d.supplier || '—',
                    d.productName || d.product || '—',
                    d.brand || '—',
                    d.rate ? `Tk ${Number(d.rate).toLocaleString('en-IN')}/kg` : '—',
                    `${purQty} ${unit}`,
                    `${recvQty} ${recvUnit}`,
                    `${remQty} ${remUnit}`,
                    statusStr
                ]);
            });

            tableRows.push([
                { content: `GRAND TOTAL (${deals.length} DEALS)`, colSpan: 7, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `${Math.round(grandTotalPurQty).toLocaleString('en-US')}`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `${Math.round(grandTotalRecvQty).toLocaleString('en-US')}`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: `${Math.round(grandTotalRemQty).toLocaleString('en-US')}`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 240, 240] } },
                { content: '', styles: { fillColor: [240, 240, 240] } }
            ]);

            autoTable(doc, {
                startY: yPos,
                head: [['SL', 'DATE', 'PUR. ID', 'SUPPLIER', 'PRODUCT', 'BRAND', 'PUR. RATE', 'PUR. TR / KG', 'RECEIVE TR / KG', 'REMAINING', 'STATUS']],
                body: tableRows,
                theme: 'plain',
                styles: {
                    fontSize: 8.5,
                    cellPadding: { top: 1.8, bottom: 1.8, left: 1.2, right: 1.2 },
                    lineColor: [0, 0, 0],
                    lineWidth: 0.1,
                    textColor: [0, 0, 0],
                    valign: 'middle',
                    overflow: 'linebreak'
                },
                headStyles: {
                    fillColor: [245, 245, 245],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    halign: 'center',
                    lineWidth: 0.1,
                    fontSize: 8,
                    cellPadding: { top: 2, bottom: 2, left: 0.8, right: 0.8 },
                    overflow: 'visible'
                },
                columnStyles: {
                    0: { halign: 'center', cellWidth: 9 },
                    1: { halign: 'center', cellWidth: 20 },
                    2: { halign: 'center', cellWidth: 22 },
                    3: { halign: 'left', cellWidth: 44 },
                    4: { halign: 'left', cellWidth: 34 },
                    5: { halign: 'left', cellWidth: 26 },
                    6: { halign: 'right', cellWidth: 22 },
                    7: { halign: 'center', cellWidth: 26 },
                    8: { halign: 'center', cellWidth: 26 },
                    9: { halign: 'center', cellWidth: 24 },
                    10: { halign: 'center', cellWidth: 24 }
                },
                margin: { left: margin, right: margin },
                didParseCell: (data) => {
                    if (data.row.section === 'body') {
                        if (data.row.index === tableRows.length - 1) {
                            data.row.pageBreak = 'avoid';
                        }
                    }
                }
            });
        }

        // --- Summary Metric Cards below the table ---
        let cardY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : yPos) + 6;
        const numCards = 4;
        const cardGap = 4;
        const totalCardGaps = cardGap * (numCards - 1);
        const cardWidth = (pageWidth - (margin * 2) - totalCardGaps) / numCards;
        const cardHeight = 15;

        if (cardY + cardHeight + 25 > pageHeight - 10) {
            doc.addPage();
            cardY = 20;
        }

        const pdfSummaryCards = [
            {
                title: 'TOTAL DEALS',
                sub: `RECORDS: ${deals.length}`,
                value: `${deals.length} Deals`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [15, 23, 42]
            },
            {
                title: 'TOTAL PUR. QTY',
                sub: 'PURCHASED',
                value: `${Math.round(grandTotalPurQty).toLocaleString('en-US')}`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [29, 78, 216]
            },
            {
                title: 'TOTAL RECEIVED',
                sub: 'RECEIVED QTY',
                value: `${Math.round(grandTotalRecvQty).toLocaleString('en-US')}`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [22, 101, 52],
                subColor: [71, 85, 105],
                valColor: [22, 101, 52]
            },
            {
                title: 'TOTAL REMAINING',
                sub: 'PENDING BALANCE',
                value: `${Math.round(grandTotalRemQty).toLocaleString('en-US')}`,
                bg: [255, 255, 255],
                border: [249, 115, 22],
                titleColor: [234, 88, 12],
                subColor: [71, 85, 105],
                valColor: [234, 88, 12]
            }
        ];

        pdfSummaryCards.forEach((c, i) => {
            const cx = margin + i * (cardWidth + cardGap);
            doc.setFillColor(...c.bg);
            doc.setDrawColor(...c.border);
            doc.setLineWidth(c.border[0] === 249 ? 0.5 : 0.2);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            // Title
            doc.setFontSize(6.8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.titleColor);
            doc.text(c.title, cx + (cardWidth / 2), cardY + 3.8, { align: 'center' });

            // Subtext
            doc.setFontSize(6.2);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...c.subColor);
            doc.text(c.sub, cx + (cardWidth / 2), cardY + 7.0, { align: 'center' });

            // Divider inside card
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.1);
            doc.line(cx + 4, cardY + 8.5, cx + cardWidth - 4, cardY + 8.5);

            // Primary Value
            doc.setFontSize(9.0);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.valColor);
            doc.text(c.value, cx + (cardWidth / 2), cardY + 13.0, { align: 'center' });
        });

        // --- Signature Section ---
        let sigY = cardY + cardHeight + 14;
        if (sigY + 12 > pageHeight - 10) {
            doc.addPage();
            sigY = 25;
        }
        const sigWidth = 50;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - PURCHASE DEAL REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Purchase_Deal_Report_${reportType || 'Deal'}${dateStr ? '_' + dateStr : ''}`);
    } catch (err) {
        console.error("Error generating Purchase Deal Report PDF:", err);
    }
};

/**
 * ============================================================================
 * DEAL RECEIVE REPORT PDF GENERATOR
 * ============================================================================
 */
export const generateDealReceiveReportPDF = async (records = [], filters = {}, dateStr = '', dealsList = [], costOfGoodsList = [], stockList = []) => {
    try {
        const doc = new jsPDF('l', 'mm', 'a4');

        const formatDateStr = (d) => {
            if (!d) return '—';
            const parts = String(d).split('T')[0].split('-');
            if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
            const dt = new Date(d);
            if (isNaN(dt.getTime())) return '—';
            return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
        };

        const resolveLcReceiveInfo = (r, deal, cogList = [], stList = []) => {
            if (!r) return { lcReceiveDate: null, status: 'Not Received', lcNo: '' };

            const recReceiveId = String(r.receiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const recId = String(r._id || '').trim();
            const recInvoice = String(r.invoiceNo || '').trim().toLowerCase();
            const recProduct = String(r.product || r.productName || deal?.productName || '').trim().toLowerCase();
            const recBrand = String(r.brand || deal?.brand || '').trim().toLowerCase();
            const recSupplier = String(r.supplier || r.supplierName || deal?.supplierName || '').trim().toLowerCase();
            const targetTruck = String(r.truckNo || '').trim().toLowerCase();

            const matchedCog = (cogList || []).find(cog => {
                const cogDrId = String(cog.dealReceiveId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                const cogDrRef = String(cog.dealReceiveRefId || '').trim();
                if (recReceiveId && cogDrId && cogDrId === recReceiveId) return true;
                if (recId && cogDrRef && cogDrRef === recId) return true;
                if (recId && cogDrId && cogDrId === recId) return true;
                return false;
            }) || (recInvoice ? (cogList || []).find(cog => {
                const cogInv = String(cog.invoiceNo || '').trim().toLowerCase();
                const cogProd = String(cog.product || '').trim().toLowerCase();
                const cogBrand = String(cog.brand || '').trim().toLowerCase();
                const cogSupp = String(cog.supplier || cog.supplierName || '').trim().toLowerCase();
                return cogInv && cogInv === recInvoice &&
                    (!recProduct || !cogProd || recProduct === cogProd) &&
                    (!recBrand || !cogBrand || recBrand === cogBrand) &&
                    (!recSupplier || !cogSupp || recSupplier === cogSupp);
            }) : null);

            const baseLcNo = (matchedCog && matchedCog.lcNo) || r.lcNo || r.lcNumber || r.lc || deal?.lcNo || deal?.lcNumber || deal?.lc || '';

            let matchedStock = null;
            if (Array.isArray(stList) && stList.length > 0) {
                const cogIdStr = String(matchedCog?._id || '');
                const targetLc = String(matchedCog?.lcNo || baseLcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                const targetInv = String(matchedCog?.invoiceNo || r.invoiceNo || '').trim().toLowerCase();
                const targetProd = String(matchedCog?.product || recProduct || '').trim().toLowerCase();
                const targetBrand = String(matchedCog?.brand || recBrand || '').trim().toLowerCase();

                matchedStock = stList.find(st => {
                    const stLc = String(st.lcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    if (cogIdStr && st.matchedCogId && String(st.matchedCogId) === cogIdStr && (!targetLc || !stLc || targetLc === stLc)) return true;
                    const stInv = String(st.invoiceNo || '').trim().toLowerCase();
                    const stProd = String(st.productName || st.product || '').trim().toLowerCase();
                    const stBrand = String(st.brand || '').trim().toLowerCase();

                    const lcMatches = targetLc && stLc && targetLc === stLc;
                    const invMatches = targetInv && stInv && targetInv === stInv;
                    if (lcMatches && invMatches) {
                        const prodMatches = !targetProd || !stProd || targetProd === stProd;
                        const brandMatches = !targetBrand || !stBrand || targetBrand === stBrand;
                        return prodMatches && brandMatches;
                    }
                    return false;
                }) || (!targetLc && targetInv ? stList.find(st => {
                    const stInv = String(st.invoiceNo || '').trim().toLowerCase();
                    const stProd = String(st.productName || st.product || '').trim().toLowerCase();
                    const stBrand = String(st.brand || '').trim().toLowerCase();
                    if (stInv && stInv === targetInv) {
                        const prodMatches = !targetProd || !stProd || targetProd === stProd;
                        const brandMatches = !targetBrand || !stBrand || targetBrand === stBrand;
                        return prodMatches && brandMatches;
                    }
                    return false;
                }) : null) || (targetLc ? stList.find(st => {
                    const stLc = String(st.lcNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    const stTruck = String(st.truckNo || '').trim().toLowerCase();
                    return stLc && targetLc === stLc && targetTruck && stTruck && targetTruck === stTruck;
                }) : null);
            }

            if (!matchedStock) {
                return {
                    lcReceiveDate: null,
                    status: 'Not Received',
                    lcNo: baseLcNo
                };
            }

            const lcReceiveDate = matchedStock.date || matchedStock.receivedDate || (Array.isArray(matchedStock.entries) ? matchedStock.entries[0]?.date : null) || null;
            const rawStatus = matchedStock.status || (Array.isArray(matchedStock.entries) ? matchedStock.entries[0]?.status : null) || 'Received';
            const s = String(rawStatus).toLowerCase();
            let displayStatus = 'Received';
            if (s.includes('pending') || s.includes('request')) {
                displayStatus = 'Pending';
            } else if (s.includes('reject')) {
                displayStatus = 'Rejected';
            } else if (s.includes('stock') || s.includes('accept') || s.includes('received')) {
                displayStatus = 'Received';
            } else {
                displayStatus = rawStatus;
            }

            return {
                lcReceiveDate,
                status: displayStatus,
                lcNo: matchedStock.lcNo || baseLcNo || ''
            };
        };

        const formatLcLast6 = (val) => {
            if (!val) return '—';
            const str = String(val).trim();
            if (!str) return '—';
            return str.length > 6 ? str.slice(-6) : str;
        };

        const pageWidth = doc.internal.pageSize.width;
        const pageHeight = doc.internal.pageSize.height;
        const margin = 9;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        // --- Header (ANI ENTERPRISE & Address) ---
        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind title
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: orange fill (#f97316)
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        const badgeTitle = "DEAL RECEIVE REPORT";
        const badgeWidth = 78;
        y += 2;
        doc.setFillColor(249, 115, 22);
        doc.roundedRect((pageWidth / 2) - (badgeWidth / 2), y, badgeWidth, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(badgeTitle, pageWidth / 2, y + 5, { align: 'center' });

        y += 9;

        // Filter info pill in center
        const printDate = dateStr || formatDateStr(new Date().toISOString().split('T')[0]);
        const dateRange = `${formatDateStr(filters?.startDate) === '—' ? 'Start' : formatDateStr(filters?.startDate)} — ${formatDateStr(filters?.endDate) === '—' ? 'Present' : formatDateStr(filters?.endDate)}`;
        const filterParts = [`Date: ${dateRange}`];
        if (filters?.supplier || filters?.supplierName) filterParts.push(`Supplier: ${filters.supplier || filters.supplierName}`);
        if (filters?.product || filters?.productName) filterParts.push(`Product: ${filters.product || filters.productName}`);
        if (filters?.brand) filterParts.push(`Brand: ${filters.brand}`);
        if (filters?.status && filters.status !== 'All') filterParts.push(`Status: ${filters.status}`);

        const filterText = filterParts.join('  |  ');
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'bold');
        const filterTextWidth = doc.getTextWidth(filterText);
        const pillWidth = Math.max(filterTextWidth + 8, 40);
        const pillX = (pageWidth / 2) - (pillWidth / 2);

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.roundedRect(pillX, y, pillWidth, 5.5, 1.5, 1.5, 'FD');

        doc.setTextColor(71, 85, 105);
        doc.text(filterText, pageWidth / 2, y + 3.8, { align: 'center' });

        // Printed on (right aligned)
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text(`Printed on: ${printDate}`, pageWidth - margin, y + 3.8, { align: 'right' });

        y += 8;

        // Table Rows Construction
        let totalTrucks = 0;
        let totalQty = 0;
        let totalNetBill = 0;
        let receivedCount = 0;

        const tableBody = records.map((r, idx) => {
            const rawDeal = (dealsList || []).find(d => {
                const dPId = String(d.purchaseId || '').replace(/-/g, '').toLowerCase();
                const rPId = String(r.purchaseId || '').replace(/-/g, '').toLowerCase();
                if (dPId && rPId && dPId === rPId) return true;
                const dId = String(d._id || '');
                const rRef = String(r.dealRefId || r.dealId || '');
                return dId && rRef && dId === rRef;
            });

            const lcInfo = resolveLcReceiveInfo(r, rawDeal, costOfGoodsList, stockList);
            if (lcInfo.status === 'Received') {
                receivedCount++;
            }

            const trucksCount = Number(r.trucks || (Array.isArray(r.truckNumbers) && r.truckNumbers.length ? r.truckNumbers.length : 1)) || 1;
            const qtyVal = parseFloat(r.quantity) || 0;
            const netBillVal = parseFloat(r.netBill || r.totalBill) || 0;
            const dollarRateVal = parseFloat(r.dollarRateBdt || r.dollarRate) || 0;
            const costingVal = parseFloat(r.costingKg) || 0;

            totalTrucks += trucksCount;
            totalQty += qtyVal;
            totalNetBill += netBillVal;

            const recIdStr = r.receiveId || `DR${String(idx + 1).padStart(4, '0')}`;
            const purIdStr = (r.purchaseId || '').replace(/-/g, '') || '—';
            const supplierStr = r.supplier || r.supplierName || '—';
            const productStr = (r.product || r.productName || '—').toUpperCase();
            const brandStr = r.brand || '—';
            const invoiceStr = r.invoiceNo || '—';
            const truckNoStr = r.truckNo || (Array.isArray(r.truckNumbers) ? r.truckNumbers.filter(Boolean).join(', ') : '—') || '—';
            const trucksStr = `${trucksCount} ${trucksCount === 1 ? 'Truck' : 'Trucks'}`;
            const qtyStr = qtyVal ? qtyVal.toLocaleString('en-IN') : '0';
            const costingStr = costingVal ? `Tk ${costingVal.toFixed(2)}` : '—';
            const lcRecDateStr = lcInfo.lcReceiveDate ? formatDateStr(lcInfo.lcReceiveDate) : '—';
            const lcNoStr = formatLcLast6(lcInfo.lcNo);
            const statusStr = lcInfo.status || 'Not Received';

            return [
                idx + 1,
                formatDateStr(r.date),
                recIdStr,
                purIdStr,
                supplierStr,
                productStr,
                brandStr,
                invoiceStr,
                truckNoStr,
                trucksStr,
                qtyStr,
                costingStr,
                lcRecDateStr,
                lcNoStr,
                statusStr
            ];
        });

        // Foot Summary Row
        const tableFoot = [
            [
                { content: 'TOTAL SUMMARY:', colSpan: 9, styles: { halign: 'right', fontStyle: 'bold', fillColor: [240, 245, 255] } },
                { content: `${totalTrucks} Trucks`, styles: { halign: 'center', fontStyle: 'bold', fillColor: [240, 245, 255] } },
                { content: `${Math.round(totalQty).toLocaleString('en-IN')} KG`, styles: { halign: 'center', fontStyle: 'bold', textColor: [22, 101, 52], fillColor: [240, 245, 255] } },
                { content: '—', styles: { halign: 'center', fillColor: [240, 245, 255] } },
                { content: '—', styles: { halign: 'center', fillColor: [240, 245, 255] } },
                { content: '—', styles: { halign: 'center', fillColor: [240, 245, 255] } },
                { content: '—', styles: { halign: 'center', fillColor: [240, 245, 255] } }
            ]
        ];

        autoTable(doc, {
            startY: y,
            head: [
                ['SL', 'Date', 'Receive ID', 'Pur. ID', 'Supplier', 'Product', 'Brand', 'Invoice No', 'Truck No', 'Trucks', 'Qty (KG)', 'Costing/KG', 'LC Rec. Date', 'LC No', 'Status']
            ],
            body: tableBody,
            foot: tableFoot,
            theme: 'plain',
            styles: {
                fontSize: 8,
                cellPadding: { top: 1.5, bottom: 1.5, left: 0.6, right: 0.6 },
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0],
                valign: 'middle',
                overflow: 'linebreak'
            },
            headStyles: {
                fillColor: [248, 250, 252],
                textColor: [51, 65, 85],
                fontStyle: 'bold',
                halign: 'center',
                lineWidth: 0.1,
                fontSize: 8,
                cellPadding: { top: 1.8, bottom: 1.8, left: 0.5, right: 0.5 }
            },
            footStyles: {
                fillColor: [240, 245, 255],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                lineWidth: 0.1,
                fontSize: 8
            },
            columnStyles: {
                0: { halign: 'center', cellWidth: 7 },
                1: { halign: 'center', cellWidth: 17 },
                2: { halign: 'center', cellWidth: 16 },
                3: { halign: 'center', cellWidth: 14 },
                4: { halign: 'left', cellWidth: 38 },
                5: { halign: 'left', cellWidth: 24 },
                6: { halign: 'left', cellWidth: 19 },
                7: { halign: 'center', cellWidth: 25 },
                8: { halign: 'left', cellWidth: 18 },
                9: { halign: 'center', cellWidth: 13 },
                10: { halign: 'center', cellWidth: 19 },
                11: { halign: 'right', cellWidth: 17 },
                12: { halign: 'center', cellWidth: 19 },
                13: { halign: 'center', cellWidth: 15 },
                14: { halign: 'center', cellWidth: 19 }
            },
            margin: { left: margin, right: margin }
        });

        let cardY = doc.lastAutoTable.finalY + 6;
        if (cardY + 22 > pageHeight - 15) {
            doc.addPage();
            cardY = 20;
        }

        // Summary Metric Cards
        const cardWidth = 66;
        const cardHeight = 15;
        const cardGap = (pageWidth - (margin * 2) - (cardWidth * 4)) / 3;

        const summaryCards = [
            {
                title: 'TOTAL RECEIVES',
                sub: 'RECORD COUNT',
                value: `${records.length}`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [15, 23, 42]
            },
            {
                title: 'TOTAL TRUCKS',
                sub: 'VEHICLES',
                value: `${totalTrucks} Trucks`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [100, 116, 139],
                subColor: [71, 85, 105],
                valColor: [29, 78, 216]
            },
            {
                title: 'TOTAL RECEIVED QTY',
                sub: 'IN KILOGRAMS',
                value: `${Math.round(totalQty).toLocaleString('en-US')} KG`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [22, 101, 52],
                subColor: [71, 85, 105],
                valColor: [22, 101, 52]
            },
            {
                title: 'RECEIVED IN STOCK',
                sub: 'ARRIVED AT WAREHOUSE',
                value: `${receivedCount} / ${records.length}`,
                bg: [248, 250, 252],
                border: [203, 213, 225],
                titleColor: [29, 78, 216],
                subColor: [71, 85, 105],
                valColor: [29, 78, 216]
            }
        ];

        summaryCards.forEach((c, i) => {
            const cx = margin + i * (cardWidth + cardGap);
            doc.setFillColor(...c.bg);
            doc.setDrawColor(...c.border);
            doc.setLineWidth(c.border[0] === 249 ? 0.5 : 0.2);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            doc.setFontSize(6.8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.titleColor);
            doc.text(c.title, cx + (cardWidth / 2), cardY + 3.8, { align: 'center' });

            doc.setFontSize(6.2);
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(...c.subColor);
            doc.text(c.sub, cx + (cardWidth / 2), cardY + 7.0, { align: 'center' });

            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.1);
            doc.line(cx + 4, cardY + 8.5, cx + cardWidth - 4, cardY + 8.5);

            doc.setFontSize(9.0);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...c.valColor);
            doc.text(c.value, cx + (cardWidth / 2), cardY + 13.0, { align: 'center' });
        });

        // Signatures Section
        let sigY = cardY + cardHeight + 14;
        if (sigY + 12 > pageHeight - 10) {
            doc.addPage();
            sigY = 25;
        }
        const sigWidth = 50;
        const sigGap = (pageWidth - (margin * 2) - (sigWidth * 3)) / 2;

        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(0);
        doc.setDrawColor(0);
        doc.setLineWidth(0.2);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(margin + sigWidth + sigGap, sigY, margin + sigWidth + sigGap + sigWidth, sigY);
        doc.text("VERIFIED BY", margin + sigWidth + sigGap + sigWidth / 2, sigY + 5, { align: 'center' });

        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 5, { align: 'center' });

        // Page Numbers Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - DEAL RECEIVE REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Deal_Receive_Report${dateStr ? '_' + dateStr : ''}`);
    } catch (err) {
        console.error("Error generating Deal Receive Report PDF:", err);
    }
};

/**
 * Generates a PDF report for Bank-to-Bank Fund Transfers.
 * @param {Array} transfers - List of fund transfer records
 * @param {Object} meta - Active filters and metadata
 */
export const generateFundTransferPDF = async (transfers = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'landscape',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;   // 297mm
        const pageHeight = doc.internal.pageSize.height; // 210mm
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Company Address on right
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Divider Line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title Badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = "BANK TO BANK FUND TRANSFER REPORT";
        const titleW = Math.max(90, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        // Metadata Box
        let infoY = y + 8.5;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 15;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const col1LabelX = margin + 4;
        const col1ValX = margin + 28;
        const col2LabelX = margin + (infoBoxWidth / 3) + 4;
        const col2ValX = margin + (infoBoxWidth / 3) + 32;
        const col3LabelX = margin + ((infoBoxWidth * 2) / 3) + 4;
        const col3ValX = margin + ((infoBoxWidth * 2) / 3) + 28;

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records';
        const totalAmount = transfers.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        // Row 1
        doc.setFont('helvetica', 'bold');
        doc.text("Date Range:", col1LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(periodStr, col1ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Source Bank:", col2LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta?.fromBankName || 'All Source Banks', col2ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Total Transfers:", col3LabelX, infoY + 5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(`${transfers.length} transfers`, col3ValX, infoY + 5);

        // Row 2
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Generated:", col1LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(dateStr, col1ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Dest. Bank:", col2LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta?.toBankName || 'All Destination Banks', col2ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Total Transferred:", col3LabelX, infoY + 11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(37, 99, 235);
        doc.text(`TK ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, col3ValX, infoY + 11);

        // Table Rows
        const tableRows = [];
        transfers.forEach((t, idx) => {
            const fromDetails = [
                t.fromBankName || '-',
                t.fromAccountNo ? `A/C: ${t.fromAccountNo}` : '',
                t.fromBranch ? `Branch: ${t.fromBranch}` : '',
                t.fromAccountName ? `Title: ${t.fromAccountName}` : ''
            ].filter(Boolean).join('\n');

            const toDetails = [
                t.toBankName || '-',
                t.toAccountNo ? `A/C: ${t.toAccountNo}` : '',
                t.toBranch ? `Branch: ${t.toBranch}` : '',
                t.toAccountName ? `Title: ${t.toAccountName}` : ''
            ].filter(Boolean).join('\n');

            const amt = Number(t.amount) || 0;
            const refDetails = [
                t.referenceNo ? `Ref: ${t.referenceNo}` : '',
                t.remarks ? `Note: ${t.remarks}` : ''
            ].filter(Boolean).join('\n') || '-';

            const userDetails = [
                t.transferredBy ? `By: ${t.transferredBy}` : '',
                t.entryByName || t.entryBy ? `Rec: ${t.entryByName || t.entryBy}` : ''
            ].filter(Boolean).join('\n') || 'Administrator';

            tableRows.push([
                { content: String(idx + 1), styles: { halign: 'center' } },
                { content: formatDate(t.date || t.transferDate || t.createdAt), styles: { halign: 'center' } },
                { content: fromDetails, styles: { halign: 'left' } },
                { content: toDetails, styles: { halign: 'left' } },
                { content: t.transferType || 'Online Banking', styles: { halign: 'center' } },
                { content: refDetails, styles: { halign: 'left' } },
                { content: userDetails, styles: { halign: 'left' } },
                {
                    content: amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    styles: { halign: 'right', fontStyle: 'bold' }
                }
            ]);
        });

        // Total Row
        tableRows.push([
            { content: 'TOTAL AMOUNT TRANSFERRED', colSpan: 7, styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            {
                content: `TK ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            }
        ]);

        autoTable(doc, {
            startY: infoY + infoBoxHeight + 4.5,
            head: [['SL', 'Date', 'Source Bank & Account (From)', 'Destination Bank & Account (To)', 'Mode / Type', 'Ref / Purpose', 'Transferred / Entry By', 'Amount (TK)']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 8,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 8,
                lineColor: [0, 0, 0],
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 10, halign: 'center' },  // SL
                1: { cellWidth: 20, halign: 'center' },  // Date
                2: { cellWidth: 60, halign: 'left' },    // From
                3: { cellWidth: 60, halign: 'left' },    // To
                4: { cellWidth: 24, halign: 'center' },  // Mode
                5: { cellWidth: 32, halign: 'left' },    // Ref
                6: { cellWidth: 35, halign: 'left' },    // Transferred By
                7: { cellWidth: 36, halign: 'right' }    // Amount
            },
            margin: { left: margin, right: margin }
        });

        // Signatures
        let sigY = doc.lastAutoTable.finalY + 24;
        if (sigY + 15 > pageHeight) {
            doc.addPage();
            sigY = 28;
        }

        const sigWidth = 50;
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.4);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(55, 65, 81);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 4, { align: 'center' });
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 4, { align: 'center' });
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 4, { align: 'center' });

        // Page Numbering Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - BANK TO BANK FUND TRANSFER REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Fund_Transfer_Report`);
    } catch (err) {
        console.error("Error generating Fund Transfer Report PDF:", err);
        alert(`Failed to generate PDF report: ${err.message}`);
    }
};

/**
 * Generates and downloads or previews a professional All Bank Accounts Balance Summary PDF report.
 * Matches ANI Enterprise ERP corporate styling with header, period metadata,
 * financial KPI summary cards, bank account rows (Opening, Deposits, Withdrawals, Closing, Remarks),
 * grand total row, signatures, and page numbers.
 * 
 * @param {Array} accountsData - List of account objects (bankName, branch, accountName, accountNo, openingBalance, totalDeposits, totalWithdrawals, netBalance, remarks, etc.)
 * @param {Object} meta - Report metadata (startDate, endDate, totalAccounts, totalOpeningBalance, totalDeposits, totalWithdrawals, netMovement, totalClosingBalance, etc.)
 */
export const generateAllBankAccountsSummaryPDF = async (accountsData = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'landscape',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;   // 297mm
        const pageHeight = doc.internal.pageSize.height; // 210mm
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: orange
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = "ALL BANK ACCOUNTS BALANCE REPORT";
        const titleW = Math.max(96, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        // Metadata Box
        let infoY = y + 8.5;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 15;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const col1LabelX = margin + 4;
        const col1ValX = margin + 30;
        const col2LabelX = margin + (infoBoxWidth / 3) + 4;
        const col2ValX = margin + (infoBoxWidth / 3) + 32;
        const col3LabelX = margin + ((infoBoxWidth * 2) / 3) + 4;
        const col3ValX = margin + ((infoBoxWidth * 2) / 3) + 30;

        const dateStr = formatDate(new Date().toISOString().split('T')[0]);
        const startStr = meta?.startDate ? formatDate(meta.startDate) : 'Start';
        const endStr = meta?.endDate ? formatDate(meta.endDate) : 'Present';
        const periodStr = meta?.startDate || meta?.endDate ? `${startStr} to ${endStr}` : 'All Records (Consolidated)';

        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        // Row 1
        doc.setFont('helvetica', 'bold');
        doc.text("Statement Period:", col1LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(periodStr, col1ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Report Scope:", col2LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("All Bank Accounts / Multi-Branch", col2ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Generated Date:", col3LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(dateStr, col3ValX, infoY + 5);

        // Row 2
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Total Accounts:", col1LabelX, infoY + 11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(37, 99, 235);
        doc.text(`${accountsData.length} Accounts`, col1ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Currency:", col2LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("BDT (Taka)", col2ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Report Format:", col3LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("Account-wise Balance Summary", col3ValX, infoY + 11);

        // 4 Summary KPI Cards
        const cardY = infoY + infoBoxHeight + 3;
        const totalCards = 4;
        const cardGap = 2.5;
        const cardWidth = (infoBoxWidth - (cardGap * (totalCards - 1))) / totalCards;
        const cardHeight = 13.5;

        const summaryCards = [
            {
                label: 'TOTAL OPENING BALANCE',
                value: `TK ${(Number(meta.totalOpeningBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [239, 246, 255],
                border: [191, 219, 254],
                text: [30, 64, 175]
            },
            {
                label: 'TOTAL DEPOSITS (+)',
                value: `TK ${(Number(meta.totalDeposits) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [240, 253, 244],
                border: [187, 247, 208],
                text: [22, 101, 52]
            },
            {
                label: 'TOTAL WITHDRAWALS (-)',
                value: `TK ${(Number(meta.totalWithdrawals) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [255, 241, 242],
                border: [254, 205, 211],
                text: [159, 18, 57]
            },
            {
                label: 'TOTAL CLOSING BALANCE',
                value: `TK ${(Number(meta.totalClosingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [245, 243, 255],
                border: [221, 214, 254],
                text: [91, 33, 182]
            }
        ];

        summaryCards.forEach((card, idx) => {
            const cx = margin + idx * (cardWidth + cardGap);
            doc.setFillColor(...card.bg);
            doc.setDrawColor(...card.border);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(100, 116, 139);
            doc.text(card.label, cx + (cardWidth / 2), cardY + 4.2, { align: 'center' });

            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...card.text);
            doc.text(card.value, cx + (cardWidth / 2), cardY + 10, { align: 'center' });
        });

        // Table Rows
        const tableRows = [];
        accountsData.forEach((acc, idx) => {
            const openBal = Number(acc.openingBalance) || 0;
            const deposits = Number(acc.totalDeposits) || 0;
            const withdrawals = Number(acc.totalWithdrawals) || 0;
            const closingBal = Number(acc.netBalance) || 0;

            const openStr = openBal !== 0
                ? openBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '0.00';
            const depStr = deposits > 0
                ? deposits.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '-';
            const withStr = withdrawals > 0
                ? withdrawals.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                : '-';
            const closeStr = closingBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            const cleanBankName = String(acc.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(acc.branch || 'Main Branch').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(acc.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(acc.accountNo || 'N/A').replace(/[\r\n]+/g, ' ').trim();

            tableRows.push([
                { content: String(idx + 1), styles: { halign: 'center' } },
                { content: cleanBankName, styles: { halign: 'left', fontStyle: 'bold', overflow: 'hidden' } },
                { content: cleanBranch, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanAccountName, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanAccountNo, styles: { halign: 'center', fontStyle: 'bold' } },
                { content: openStr, styles: { halign: 'right' } },
                { content: depStr, styles: { halign: 'right', fontStyle: deposits > 0 ? 'bold' : 'normal', textColor: deposits > 0 ? [22, 101, 52] : [0, 0, 0] } },
                { content: withStr, styles: { halign: 'right', fontStyle: withdrawals > 0 ? 'bold' : 'normal', textColor: withdrawals > 0 ? [159, 18, 57] : [0, 0, 0] } },
                { content: closeStr, styles: { halign: 'right', fontStyle: 'bold', textColor: closingBal < 0 ? [159, 18, 57] : [0, 0, 0] } },
                { content: '', styles: { halign: 'center' } }
            ]);
        });

        // Grand Total Row
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            {
                content: (Number(meta.totalOpeningBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] }
            },
            {
                content: (Number(meta.totalDeposits) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [22, 101, 52] }
            },
            {
                content: (Number(meta.totalWithdrawals) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [159, 18, 57] }
            },
            {
                content: (Number(meta.totalClosingBalance) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: (Number(meta.totalClosingBalance) || 0) < 0 ? [159, 18, 57] : [0, 0, 0] }
            },
            { content: '', styles: { fillColor: [245, 245, 245] } }
        ]);

        autoTable(doc, {
            startY: cardY + cardHeight + 4.5,
            head: [['SL', 'Bank Name', 'Branch', 'Account Title', 'Account Number', 'Opening Bal (TK)', 'Total Deposit (+) (TK)', 'Total Withdraw (-) (TK)', 'Closing Bal (TK)', 'Remarks']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 7.5,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 7.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },                           // SL
                1: { cellWidth: 46, halign: 'left', overflow: 'hidden' },        // Bank Name - no line break
                2: { cellWidth: 32, halign: 'left', overflow: 'hidden' },        // Branch - reduced
                3: { cellWidth: 48, halign: 'left', overflow: 'hidden' },        // Account Title - no line break
                4: { cellWidth: 25, halign: 'center' },                          // Account Number
                5: { cellWidth: 22, halign: 'right' },                           // Opening Bal
                6: { cellWidth: 22, halign: 'right' },                           // Deposit (+)
                7: { cellWidth: 22, halign: 'right' },                           // Withdraw (-)
                8: { cellWidth: 23, halign: 'right' },                           // Closing Bal
                9: { cellWidth: 29, halign: 'center' }                           // Remarks - increased
            },
            margin: { left: margin, right: margin }
        });

        // Signatures
        let sigY = doc.lastAutoTable.finalY + 22;
        if (sigY + 15 > pageHeight) {
            doc.addPage();
            sigY = 28;
        }

        const sigWidth = 50;
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.4);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(55, 65, 81);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 4, { align: 'center' });
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 4, { align: 'center' });
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 4, { align: 'center' });

        // Page Numbering Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - ALL BANK ACCOUNTS BALANCE REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        openPdfDocument(doc, `Bank_Accounts_Summary`);
    } catch (err) {
        console.error("Error generating All Bank Accounts Summary PDF:", err);
        alert(`Failed to generate PDF report: ${err.message}`);
    }
};

/**
 * Generates an executive PDF report for Bank Deposits.
 * Features: Landscape A4, corporate header, metadata box, 4 KPI cards, full transaction register, grand totals, and signatures.
 * 
 * @param {Array} deposits - List of deposit objects
 * @param {Object} meta - Active filters and metadata (startDate, endDate, bankName, branch, totalAmount, count, todayAmount, activeBanks, etc.)
 */
export const generateBankDepositReportPDF = async (deposits = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'landscape',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;   // 297mm
        const pageHeight = doc.internal.pageSize.height; // 210mm
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: orange
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = "BANK DEPOSIT REPORT";
        const titleW = Math.max(90, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        // Metadata Box
        let infoY = y + 8.5;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 15;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const col1LabelX = margin + 4;
        const col1ValX = margin + 30;
        const col2LabelX = margin + (infoBoxWidth / 3) + 4;
        const col2ValX = margin + (infoBoxWidth / 3) + 32;
        const col3LabelX = margin + ((infoBoxWidth * 2) / 3) + 4;
        const col3ValX = margin + ((infoBoxWidth * 2) / 3) + 30;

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

        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        // Row 1
        doc.setFont('helvetica', 'bold');
        doc.text("Statement Period:", col1LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(periodStr, col1ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Scope / Bank:", col2LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(scopeStr, col2ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Generated Date:", col3LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(dateStr, col3ValX, infoY + 5);

        // Row 2
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Total Entries:", col1LabelX, infoY + 11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(37, 99, 235);
        doc.text(`${deposits.length} Records`, col1ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Deposit Type:", col2LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta?.depositType || 'All Types', col2ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Currency:", col3LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("BDT (Taka)", col3ValX, infoY + 11);

        // 4 Summary KPI Cards
        const cardY = infoY + infoBoxHeight + 3;
        const totalCards = 4;
        const cardGap = 2.5;
        const cardWidth = (infoBoxWidth - (cardGap * (totalCards - 1))) / totalCards;
        const cardHeight = 13.5;

        const totalAmount = deposits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
        const todayStr = new Date().toISOString().split('T')[0];
        const todayAmount = meta?.todayAmount !== undefined
            ? Number(meta.todayAmount) || 0
            : deposits.filter(d => (d.date ? String(d.date).split('T')[0] : '') === todayStr).reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const activeBanksCount = meta?.activeBanks !== undefined
            ? meta.activeBanks
            : new Set(deposits.map(d => d.bankName).filter(Boolean)).size;

        const summaryCards = [
            {
                label: 'TOTAL DEPOSITS',
                value: `TK ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [239, 246, 255],
                border: [191, 219, 254],
                text: [30, 64, 175]
            },
            {
                label: 'TOTAL ENTRIES',
                value: `${deposits.length} Records`,
                bg: [238, 242, 255],
                border: [199, 210, 254],
                text: [67, 56, 202]
            },
            {
                label: "TODAY'S DEPOSIT",
                value: `TK ${todayAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [240, 253, 244],
                border: [187, 247, 208],
                text: [22, 101, 52]
            },
            {
                label: 'RECEIVING BANKS',
                value: `${activeBanksCount} Active Banks`,
                bg: [240, 249, 255],
                border: [186, 230, 253],
                text: [3, 105, 161]
            }
        ];

        summaryCards.forEach((card, idx) => {
            const cx = margin + idx * (cardWidth + cardGap);
            doc.setFillColor(...card.bg);
            doc.setDrawColor(...card.border);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(100, 116, 139);
            doc.text(card.label, cx + (cardWidth / 2), cardY + 4.2, { align: 'center' });

            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...card.text);
            doc.text(card.value, cx + (cardWidth / 2), cardY + 10, { align: 'center' });
        });

        // Table Rows
        const tableRows = [];
        deposits.forEach((item, idx) => {
            const amt = Number(item.amount) || 0;
            const amtStr = amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const cleanBank = String(item.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(item.branch ? (item.branch.toLowerCase().includes('branch') ? item.branch : `${item.branch} Branch`) : '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(item.accountNo || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(item.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanType = String(item.depositType || 'Deposit').replace(/[\r\n]+/g, ' ').trim();
            const cleanRef = String(item.referenceNo || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanDepositor = String(item.depositedBy || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRemarks = item.remarks || item.note ? String(item.remarks || item.note).replace(/[\r\n]+/g, ' ').trim() : '';

            tableRows.push([
                { content: String(idx + 1), styles: { halign: 'center' } },
                { content: formatDate(item.date), styles: { halign: 'center' } },
                { content: cleanBank, styles: { halign: 'left', fontStyle: 'bold', overflow: 'hidden' } },
                { content: cleanBranch, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanAccountNo, styles: { halign: 'center', fontStyle: 'bold' } },
                { content: cleanAccountName, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanType, styles: { halign: 'center' } },
                { content: cleanRef, styles: { halign: 'center' } },
                { content: cleanDepositor, styles: { halign: 'left', overflow: 'hidden' } },
                { content: amtStr, styles: { halign: 'right', fontStyle: 'bold', textColor: [22, 101, 52] } },
                { content: cleanRemarks, styles: { halign: 'left', overflow: 'hidden' } }
            ]);
        });

        // Grand Total Row
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 9, styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            {
                content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [22, 101, 52] }
            },
            { content: '', styles: { fillColor: [245, 245, 245] } }
        ]);

        autoTable(doc, {
            startY: cardY + cardHeight + 4.5,
            head: [['SL', 'Date', 'Bank Name', 'Branch', 'Account No', 'Account Name', 'Deposit Type', 'Slip / Ref #', 'Deposited By', 'Amount (TK)', 'Remarks']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 7.5,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 7.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },                           // SL
                1: { cellWidth: 18, halign: 'center' },                          // Date
                2: { cellWidth: 35, halign: 'left', overflow: 'hidden' },        // Bank Name
                3: { cellWidth: 26, halign: 'left', overflow: 'hidden' },        // Branch
                4: { cellWidth: 26, halign: 'center' },                          // Account No
                5: { cellWidth: 36, halign: 'left', overflow: 'hidden' },        // Account Name
                6: { cellWidth: 22, halign: 'center' },                          // Deposit Type
                7: { cellWidth: 22, halign: 'center' },                          // Slip / Ref #
                8: { cellWidth: 26, halign: 'left', overflow: 'hidden' },        // Deposited By
                9: { cellWidth: 26, halign: 'right' },                          // Amount (TK)
                10: { cellWidth: 32, halign: 'left', overflow: 'hidden' }        // Remarks
            },
            margin: { left: margin, right: margin }
        });

        // Signatures
        let sigY = doc.lastAutoTable.finalY + 22;
        if (sigY + 15 > pageHeight) {
            doc.addPage();
            sigY = 28;
        }

        const sigWidth = 50;
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.4);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(55, 65, 81);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 4, { align: 'center' });
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 4, { align: 'center' });
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 4, { align: 'center' });

        // Page Numbering Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - BANK DEPOSIT REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        const dAcc = meta?.accountName || '';
        openPdfDocument(doc, `Bank_Deposit_Report${dAcc ? '_' + dAcc : ''}`);
    } catch (err) {
        console.error("Error generating Bank Deposit Report PDF:", err);
        alert(`Failed to generate PDF report: ${err.message}`);
    }
};

/**
 * Generates an executive PDF report for Bank Withdrawals.
 * Features: Landscape A4, corporate header, metadata box, 4 KPI cards, full transaction register, grand totals, and signatures.
 * 
 * @param {Array} withdrawals - List of withdrawal objects
 * @param {Object} meta - Active filters and metadata (startDate, endDate, bankName, branch, totalAmount, count, todayAmount, activeBanks, etc.)
 */
export const generateBankWithdrawalReportPDF = async (withdrawals = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'landscape',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;   // 297mm
        const pageHeight = doc.internal.pageSize.height; // 210mm
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 18, 18);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 18, 18, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(16);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 9, margin + 11, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 22;
        const headerYPos = margin + 11;

        doc.setFontSize(26);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        // Drop shadow behind text
        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        // Main text: orange
        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') {
            doc.setTextRenderingMode(0);
        }
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Address (right aligned)
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 20;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2;
        doc.setFillColor(249, 115, 22);
        const titleText = "BANK WITHDRAWAL REPORT";
        const titleW = Math.max(90, doc.getTextWidth(titleText) + 20);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 5, { align: 'center' });

        // Metadata Box
        let infoY = y + 8.5;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 15;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const col1LabelX = margin + 4;
        const col1ValX = margin + 30;
        const col2LabelX = margin + (infoBoxWidth / 3) + 4;
        const col2ValX = margin + (infoBoxWidth / 3) + 32;
        const col3LabelX = margin + ((infoBoxWidth * 2) / 3) + 4;
        const col3ValX = margin + ((infoBoxWidth * 2) / 3) + 30;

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

        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);

        // Row 1
        doc.setFont('helvetica', 'bold');
        doc.text("Statement Period:", col1LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(periodStr, col1ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Scope / Bank:", col2LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(scopeStr, col2ValX, infoY + 5);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Generated Date:", col3LabelX, infoY + 5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(dateStr, col3ValX, infoY + 5);

        // Row 2
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Total Entries:", col1LabelX, infoY + 11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(225, 29, 72);
        doc.text(`${withdrawals.length} Records`, col1ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Withdrawal Type:", col2LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(meta?.withdrawalType || 'All Types', col2ValX, infoY + 11);

        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Currency:", col3LabelX, infoY + 11);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text("BDT (Taka)", col3ValX, infoY + 11);

        // 4 Summary KPI Cards
        const cardY = infoY + infoBoxHeight + 3;
        const totalCards = 4;
        const cardGap = 2.5;
        const cardWidth = (infoBoxWidth - (cardGap * (totalCards - 1))) / totalCards;
        const cardHeight = 13.5;

        const totalAmount = withdrawals.reduce((sum, w) => sum + (Number(w.amount) || 0), 0);
        const todayStr = new Date().toISOString().split('T')[0];
        const todayAmount = meta?.todayAmount !== undefined
            ? Number(meta.todayAmount) || 0
            : withdrawals.filter(w => (w.date ? String(w.date).split('T')[0] : '') === todayStr).reduce((s, w) => s + (Number(w.amount) || 0), 0);
        const activeBanksCount = meta?.activeBanks !== undefined
            ? meta.activeBanks
            : new Set(withdrawals.map(w => w.bankName).filter(Boolean)).size;

        const summaryCards = [
            {
                label: 'TOTAL WITHDRAWALS',
                value: `TK ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [255, 241, 242],
                border: [254, 205, 211],
                text: [159, 18, 57]
            },
            {
                label: 'TOTAL ENTRIES',
                value: `${withdrawals.length} Records`,
                bg: [238, 242, 255],
                border: [199, 210, 254],
                text: [67, 56, 202]
            },
            {
                label: "TODAY'S WITHDRAWAL",
                value: `TK ${todayAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                bg: [255, 241, 242],
                border: [254, 205, 211],
                text: [190, 18, 60]
            },
            {
                label: 'ACTIVE BANKS',
                value: `${activeBanksCount} Active Banks`,
                bg: [240, 249, 255],
                border: [186, 230, 253],
                text: [3, 105, 161]
            }
        ];

        summaryCards.forEach((card, idx) => {
            const cx = margin + idx * (cardWidth + cardGap);
            doc.setFillColor(...card.bg);
            doc.setDrawColor(...card.border);
            doc.setLineWidth(0.3);
            doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

            doc.setFontSize(6.5);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(100, 116, 139);
            doc.text(card.label, cx + (cardWidth / 2), cardY + 4.2, { align: 'center' });

            doc.setFontSize(8);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(...card.text);
            doc.text(card.value, cx + (cardWidth / 2), cardY + 10, { align: 'center' });
        });

        // Table Rows
        const tableRows = [];
        withdrawals.forEach((item, idx) => {
            const amt = Number(item.amount) || 0;
            const amtStr = amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const cleanBank = String(item.bankName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanBranch = String(item.branch ? (item.branch.toLowerCase().includes('branch') ? item.branch : `${item.branch} Branch`) : '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountNo = String(item.accountNo || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanAccountName = String(item.accountName || '-').replace(/[\r\n]+/g, ' ').trim();
            const cleanType = String(item.withdrawalType || 'Withdrawal').replace(/[\r\n]+/g, ' ').trim();
            const cleanRef = String(item.referenceNo || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRecipient = String(item.withdrawnBy || '—').replace(/[\r\n]+/g, ' ').trim();
            const cleanRemarks = item.remarks || item.note ? String(item.remarks || item.note).replace(/[\r\n]+/g, ' ').trim() : '';

            tableRows.push([
                { content: String(idx + 1), styles: { halign: 'center' } },
                { content: formatDate(item.date), styles: { halign: 'center' } },
                { content: cleanBank, styles: { halign: 'left', fontStyle: 'bold', overflow: 'hidden' } },
                { content: cleanBranch, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanAccountNo, styles: { halign: 'center', fontStyle: 'bold' } },
                { content: cleanAccountName, styles: { halign: 'left', overflow: 'hidden' } },
                { content: cleanType, styles: { halign: 'center' } },
                { content: cleanRef, styles: { halign: 'center' } },
                { content: cleanRecipient, styles: { halign: 'left', overflow: 'hidden' } },
                { content: amtStr, styles: { halign: 'right', fontStyle: 'bold', textColor: [159, 18, 57] } },
                { content: cleanRemarks, styles: { halign: 'left', overflow: 'hidden' } }
            ]);
        });

        // Grand Total Row
        tableRows.push([
            { content: 'GRAND TOTAL', colSpan: 9, styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [0, 0, 0] } },
            {
                content: totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                styles: { halign: 'right', fontStyle: 'bold', fillColor: [245, 245, 245], textColor: [159, 18, 57] }
            },
            { content: '', styles: { fillColor: [245, 245, 245] } }
        ]);

        autoTable(doc, {
            startY: cardY + cardHeight + 4.5,
            head: [['SL', 'Date', 'Bank Name', 'Branch', 'Account No', 'Account Name', 'Type', 'Cheque / Ref #', 'Withdrawn By', 'Amount (TK)', 'Remarks']],
            body: tableRows,
            theme: 'grid',
            styles: {
                fontSize: 7.5,
                cellPadding: 1.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1,
                textColor: [0, 0, 0]
            },
            headStyles: {
                fillColor: [245, 245, 245],
                textColor: [0, 0, 0],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 7.5,
                lineColor: [0, 0, 0],
                lineWidth: 0.1
            },
            columnStyles: {
                0: { cellWidth: 8, halign: 'center' },                           // SL
                1: { cellWidth: 18, halign: 'center' },                          // Date
                2: { cellWidth: 35, halign: 'left', overflow: 'hidden' },        // Bank Name
                3: { cellWidth: 26, halign: 'left', overflow: 'hidden' },        // Branch
                4: { cellWidth: 26, halign: 'center' },                          // Account No
                5: { cellWidth: 36, halign: 'left', overflow: 'hidden' },        // Account Name
                6: { cellWidth: 22, halign: 'center' },                          // Type
                7: { cellWidth: 22, halign: 'center' },                          // Cheque / Ref #
                8: { cellWidth: 26, halign: 'left', overflow: 'hidden' },        // Withdrawn By
                9: { cellWidth: 26, halign: 'right' },                          // Amount (TK)
                10: { cellWidth: 32, halign: 'left', overflow: 'hidden' }        // Remarks
            },
            margin: { left: margin, right: margin }
        });

        // Signatures
        let sigY = doc.lastAutoTable.finalY + 22;
        if (sigY + 15 > pageHeight) {
            doc.addPage();
            sigY = 28;
        }

        const sigWidth = 50;
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.4);
        doc.setLineDashPattern([1, 1], 0);

        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(55, 65, 81);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 4, { align: 'center' });
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 4, { align: 'center' });
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 4, { align: 'center' });

        // Page Numbering Footer
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - BANK WITHDRAWAL REPORT', margin, pageHeight - 5);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
        }

        const wAcc = meta?.accountName || '';
        openPdfDocument(doc, `Bank_Withdrawal_Report${wAcc ? '_' + wAcc : ''}`);
    } catch (err) {
        console.error("Error generating Bank Withdrawal Report PDF:", err);
        alert(`Failed to generate PDF report: ${err.message}`);
    }
};

export const generateAttendanceReportPDF = async (logs = [], meta = {}) => {
    try {
        const doc = new jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: 'a4'
        });

        const pageWidth = doc.internal.pageSize.width;   // 210mm
        const pageHeight = doc.internal.pageSize.height; // 297mm
        const margin = 10;

        // Load company logo
        const logoImg = await new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            };
            img.onerror = () => resolve(null);
            img.src = '/logo.png';
        });

        if (logoImg) {
            doc.addImage(logoImg, 'PNG', margin, margin, 16, 16);
        } else {
            doc.setFillColor(249, 115, 22);
            doc.roundedRect(margin, margin, 16, 16, 3, 3, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFontSize(14);
            doc.setFont('helvetica', 'bold');
            doc.text("A", margin + 8, margin + 10, { align: 'center' });
        }

        await preloadFrauncesFont().catch(() => { });
        const isFrauncesLoaded = ensureFrauncesFont(doc);

        const xPos = margin + 20;
        const headerYPos = margin + 10;

        doc.setFontSize(22);
        if (isFrauncesLoaded) {
            doc.setFont('Fraunces', 'normal');
        } else {
            doc.setFont('helvetica', 'bold');
        }

        doc.setTextColor(210, 210, 210);
        if (typeof doc.setTextRenderingMode === 'function') doc.setTextRenderingMode(0);
        doc.text("ANI ENTERPRISE", xPos + 0.3, headerYPos + 0.3);

        doc.setTextColor(249, 115, 22);
        if (typeof doc.setTextRenderingMode === 'function') doc.setTextRenderingMode(0);
        doc.text("ANI ENTERPRISE", xPos, headerYPos);

        // Company address (right aligned)
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(0, 0, 0);
        doc.text([
            "766, H.M Tower, Level-06",
            "Borogola, Bogura, Bangladesh",
            "Tel: +8802588813057",
            "Email: anienterprise051@gmail.com"
        ], pageWidth - margin, margin + 2, { align: 'right', lineHeightFactor: 1.15 });

        // Orange divider line
        let y = margin + 18;
        doc.setDrawColor(249, 115, 22);
        doc.setLineWidth(0.6);
        doc.line(margin, y, pageWidth - margin, y);

        // Title badge
        y += 2.5;
        doc.setFillColor(249, 115, 22);
        const titleText = "ATTENDANCE LOGS REPORT";
        const titleW = Math.max(76, doc.getTextWidth(titleText) + 18);
        doc.roundedRect((pageWidth / 2) - (titleW / 2), y, titleW, 7, 2, 2, 'F');
        doc.setFontSize(10.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(titleText, pageWidth / 2, y + 4.9, { align: 'center' });

        // Determine if multiple distinct employees exist in logs
        const uniqueEmpKeys = new Set(
            logs.map(l => String(l.employeeId || l.employeeEmpId || l.employeeName || '')).filter(Boolean)
        );
        const hasMultipleEmployees = !meta?.employeeName && uniqueEmpKeys.size > 1;

        let employeeLabel = meta?.employeeName || '';
        if (!employeeLabel && uniqueEmpKeys.size === 1 && logs.length > 0) {
            const first = logs[0];
            employeeLabel = `${first.employeeName || 'Employee'}${first.employeeEmpId ? ` (${first.employeeEmpId})` : ''}`;
        }
        if (!employeeLabel) {
            employeeLabel = 'All Employees';
        }

        const startStr = meta?.fromDate ? formatDate(meta.fromDate) : 'Start';
        const endStr = meta?.toDate ? formatDate(meta.toDate) : 'Today';
        const periodStr = (meta?.fromDate && meta?.toDate && meta.fromDate === meta.toDate)
            ? startStr
            : `${startStr} to ${endStr}`;
        const statusStr = meta?.status ? String(meta.status).replace('_', ' ') : 'All Status';
        const genDateStr = formatDate(new Date().toISOString().split('T')[0]);

        // Metadata box
        const infoY = y + 9;
        const infoBoxWidth = pageWidth - (margin * 2);
        const infoBoxHeight = 14;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(margin, infoY, infoBoxWidth, infoBoxHeight, 2, 2, 'FD');

        const leftLabelX = margin + 4;
        const leftValX = margin + 26;
        const rightLabelX = margin + (infoBoxWidth / 2) + 4;
        const rightValX = margin + (infoBoxWidth / 2) + 28;

        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text("Employee:", leftLabelX, infoY + 5.2);
        doc.text("Period:", leftLabelX, infoY + 10.5);
        doc.text("Status Filter:", rightLabelX, infoY + 5.2);
        doc.text("Generated:", rightLabelX, infoY + 10.5);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(15, 23, 42);
        doc.text(String(employeeLabel).slice(0, 38), leftValX, infoY + 5.2);
        doc.text(periodStr, leftValX, infoY + 10.5);
        doc.text(statusStr, rightValX, infoY + 5.2);
        doc.text(genDateStr, rightValX, infoY + 10.5);

        // Helpers for formatting time & totals
        const fmtTime12 = (d) => {
            if (!d) return '—';
            try {
                return new Date(d).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                    timeZone: 'Asia/Dhaka'
                });
            } catch (_) {
                return '—';
            }
        };

        const resolveTotalPunch = (log) => {
            if (typeof log.totalPunches === 'number') return log.totalPunches;
            if (log.firstPunchIn && log.lastPunchOut) {
                return String(log.firstPunchIn) === String(log.lastPunchOut) ? 1 : 2;
            }
            return (log.firstPunchIn || log.lastPunchOut) ? 1 : 0;
        };

        // Sort chronologically (or preserve order if same date)
        const sortedLogs = [...logs].sort((a, b) => {
            const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
            if (dCmp !== 0) return dCmp;
            return String(a.employeeName || '').localeCompare(String(b.employeeName || ''));
        });

        let totalHoursSum = 0;
        let totalOtSum = 0;
        let totalPunchesSum = 0;
        let presentCount = 0;
        let lateCount = 0;
        let absentCount = 0;

        const bodyRows = sortedLogs.map((log, idx) => {
            const hrs = Number(log.totalHours) || 0;
            const ot = Number(log.overtimeHours) || 0;
            const punches = resolveTotalPunch(log);
            totalHoursSum += hrs;
            totalOtSum += ot;
            totalPunchesSum += punches;

            if (log.status === 'PRESENT') presentCount++;
            else if (log.status === 'LATE') lateCount++;
            else if (log.status === 'ABSENT') absentCount++;

            const hrsText = hrs > 0
                ? `${Number(hrs.toFixed(2))}h`
                : (log.status === 'PRESENT' || log.status === 'LATE' ? '0h' : '—');
            const otText = ot > 0 ? `+${Number(ot.toFixed(2))}h` : '0h';
            const statusLabel = (log.status || '—').replace('_', ' ')
                + (log.status === 'LATE' && log.lateMinutes > 0 ? ` (${log.lateMinutes}m)` : '');

            if (hasMultipleEmployees) {
                const empText = `${log.employeeName || '—'}${log.employeeEmpId ? ` (${log.employeeEmpId})` : ''}`;
                return [
                    idx + 1,
                    formatDate(log.date),
                    empText,
                    fmtTime12(log.firstPunchIn),
                    fmtTime12(log.lastPunchOut),
                    hrsText,
                    otText,
                    statusLabel,
                    punches
                ];
            }

            return [
                idx + 1,
                formatDate(log.date),
                fmtTime12(log.firstPunchIn),
                fmtTime12(log.lastPunchOut),
                hrsText,
                otText,
                statusLabel,
                punches
            ];
        });

        const tableHead = hasMultipleEmployees
            ? [['SL', 'Date', 'Employee', 'In Time', 'Out Time', 'Hours', 'OT', 'Status', 'Total Punch']]
            : [['SL', 'Date', 'In Time', 'Out Time', 'Hours', 'OT', 'Status', 'Total Punch']];

        const summaryRow = hasMultipleEmployees
            ? ['', 'TOTAL', `${sortedLogs.length} Record(s)`, '', '', `${Number(totalHoursSum.toFixed(2))}h`, `${Number(totalOtSum.toFixed(2))}h`, `P:${presentCount} L:${lateCount} A:${absentCount}`, totalPunchesSum]
            : ['', 'TOTAL', `${sortedLogs.length} Record(s)`, '', `${Number(totalHoursSum.toFixed(2))}h`, `${Number(totalOtSum.toFixed(2))}h`, `P:${presentCount} L:${lateCount} A:${absentCount}`, totalPunchesSum];

        const colStyles = hasMultipleEmployees
            ? {
                0: { halign: 'center', cellWidth: 10 },
                1: { halign: 'center', cellWidth: 21 },
                2: { halign: 'left', cellWidth: 42 },
                3: { halign: 'center', cellWidth: 20 },
                4: { halign: 'center', cellWidth: 20 },
                5: { halign: 'center', cellWidth: 16 },
                6: { halign: 'center', cellWidth: 15 },
                7: { halign: 'center', cellWidth: 26 },
                8: { halign: 'center', cellWidth: 20 }
            }
            : {
                0: { halign: 'center', cellWidth: 12 },
                1: { halign: 'center', cellWidth: 26 },
                2: { halign: 'center', cellWidth: 26 },
                3: { halign: 'center', cellWidth: 26 },
                4: { halign: 'center', cellWidth: 22 },
                5: { halign: 'center', cellWidth: 20 },
                6: { halign: 'center', cellWidth: 34 },
                7: { halign: 'center', cellWidth: 24 }
            };

        autoTable(doc, {
            startY: infoY + infoBoxHeight + 4,
            head: tableHead,
            body: bodyRows,
            foot: [summaryRow],
            margin: { left: margin, right: margin },
            theme: 'grid',
            styles: {
                fontSize: 8.5,
                cellPadding: 2.6,
                textColor: [30, 41, 59],
                lineColor: [226, 232, 240],
                lineWidth: 0.25,
                valign: 'middle'
            },
            headStyles: {
                fillColor: [30, 64, 175],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 8.5
            },
            footStyles: {
                fillColor: [241, 245, 249],
                textColor: [15, 23, 42],
                fontStyle: 'bold',
                halign: 'center',
                fontSize: 8.5
            },
            alternateRowStyles: {
                fillColor: [248, 250, 252]
            },
            columnStyles: colStyles,
            didParseCell: (data) => {
                const statusColIdx = hasMultipleEmployees ? 7 : 6;
                if (data.section === 'body' && data.column.index === statusColIdx) {
                    const txt = String(data.cell.raw || '').toUpperCase();
                    if (txt.startsWith('PRESENT')) {
                        data.cell.styles.textColor = [22, 163, 74];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (txt.startsWith('LATE')) {
                        data.cell.styles.textColor = [217, 119, 6];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (txt.startsWith('ABSENT')) {
                        data.cell.styles.textColor = [220, 38, 38];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (txt.startsWith('LEAVE')) {
                        data.cell.styles.textColor = [37, 99, 235];
                        data.cell.styles.fontStyle = 'bold';
                    }
                }
            }
        });

        // Signatures block
        let sigY = (doc.lastAutoTable?.finalY || (infoY + 40)) + 22;
        if (sigY > pageHeight - 20) {
            doc.addPage();
            sigY = 30;
        }
        const sigWidth = 44;
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.3);
        doc.line(margin, sigY, margin + sigWidth, sigY);
        doc.line(pageWidth / 2 - sigWidth / 2, sigY, pageWidth / 2 + sigWidth / 2, sigY);
        doc.line(pageWidth - margin - sigWidth, sigY, pageWidth - margin, sigY);

        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text("PREPARED BY", margin + sigWidth / 2, sigY + 4.2, { align: 'center' });
        doc.text("VERIFIED BY", pageWidth / 2, sigY + 4.2, { align: 'center' });
        doc.text("AUTHORIZED SIGNATURE", pageWidth - margin - sigWidth / 2, sigY + 4.2, { align: 'center' });

        // Footer page numbering
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(148, 163, 184);
            doc.text('M/S ANI ENTERPRISE - ATTENDANCE LOGS REPORT', margin, pageHeight - 6);
            doc.text(`Page ${i} of ${pageCount}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
        }

        const safeEmp = meta?.employeeName ? `_${sanitizePdfFileName(meta.employeeName)}` : '';
        const safeDate = meta?.fromDate ? `_${meta.fromDate}` : '';
        openPdfDocument(doc, `Attendance_Report${safeEmp}${safeDate}`);
    } catch (err) {
        console.error("Error generating Attendance Report PDF:", err);
        alert(`Failed to generate PDF report: ${err.message}`);
    }
};






