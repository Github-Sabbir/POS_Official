/*
 * Shared POS "Sale Completed" invoice preview.
 *
 * One canonical post-save flow for every POS template (Classic / Dept / Tile):
 *   save  → this preview opens with the real printable invoice
 *   Enter → prints (N copies when the Enter-to-save flow shows the Copies box)
 *   Esc   → closes and puts the cursor back in the sale form for the next sale
 *
 * Only the Classic view used to have a preview. Dept and Tile showed a plain
 * "View / print the invoice?" confirm with no print button at all — the reason
 * this file exists.
 *
 * Pairs with Areas/Sales/Views/POS/_InvoicePreviewModal.cshtml, which owns the
 * markup and the print CSS. Host view:
 *     window.bbPosInvoicePreview.init({ focusAfterClose: '#entryBarcode' });
 *     ... on a successful save: window.bbPosInvoicePreview.open(uuid);
 */
window.bbPosInvoicePreview = (function () {
    'use strict';

    var opts = {
        showBox: false,          // Box column (pcs / pieces-per-box)
        showFree: false,         // Free-qty column
        overallDiscount: true,   // Discount row in the totals block
        smsEnabled: false,       // SMS strip under the invoice
        focusAfterClose: null    // selector focused when the preview closes
    };
    var lastUuid = null;
    // Cash tendered for the sale being previewed (null = unknown, e.g. a reprint).
    var tendered = null;

    function el(id) { return document.getElementById(id); }
    function modal() { return el('invoicePrintModal'); }
    function isOpen() { var m = modal(); return !!m && m.style.display === 'flex'; }

    function numberToWords(num) {
        if (num === 0) return 'Zero Taka Only';
        var ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
                    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
        var tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

        function convert(n) {
            if (n < 20) return ones[n];
            if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
            if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convert(n % 100) : '');
            if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + convert(n % 1000) : '');
            if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + convert(n % 100000) : '');
            return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + convert(n % 10000000) : '');
        }

        return convert(Math.floor(Math.abs(num))) + ' Taka Only';
    }

    function formatLocalDateTime(isoStr) {
        if (!isoStr) return '';
        var d = new Date(isoStr);
        var dd = String(d.getDate()).padStart(2, '0');
        var mm = String(d.getMonth() + 1).padStart(2, '0');
        var yyyy = d.getFullYear();
        // 12/24-hour per Report Setting (window.bbClock, _Layout)
        return dd + '/' + mm + '/' + yyyy + ' ' + window.bbClock(d.getHours(), d.getMinutes(), d.getSeconds());
    }

    function setText(id, value) { var e = el(id); if (e) e.textContent = value; }

    function fill(inv) {
        setText('printCompanyName', inv.companyName || '');
        setText('printCompanyAddress', inv.companyAddress || '');
        setText('printCompanyPhone', inv.companyPhone ? 'Tel: ' + inv.companyPhone : '');
        setText('printCreatedAt', inv.createdAtFormatted
            || (inv.createdAtMs ? formatLocalDateTime(new Date(inv.createdAtMs).toISOString()) : ''));
        setText('printTime', inv.printTime
            || formatLocalDateTime((window.serverNow ? window.serverNow() : new Date()).toISOString()));

        setText('printInvoiceNo', inv.invoiceNumber);
        setText('printInvoiceDate', inv.invoiceDate);

        var codeEl = el('printCustomerCode');
        if (codeEl) {
            codeEl.textContent = inv.customerCode || '';
            codeEl.parentElement.style.display = inv.customerCode ? '' : 'none';
        }
        setText('printCustomerName', inv.customerName);
        var grpWrap = el('printCustomerGroupWrap');
        if (grpWrap) {
            setText('printCustomerGroup', inv.customerGroup || '');
            grpWrap.style.display = inv.customerGroup ? '' : 'none';
        }
        setText('printCustomerPhone', inv.customerPhone || '');
        setText('printCustomerAddress', inv.customerAddress || '');
        setText('printPaymentMethod', inv.paymentMethod);

        var descRow = el('printDescriptionRow');
        if (descRow) {
            if (inv.notes) { setText('printDescription', inv.notes); descRow.style.display = 'block'; }
            else { descRow.style.display = 'none'; }
        }

        // Items with SN
        // ⚠️ Quantities are weights here (0.05 kg, 0.1 kg …). Adding them as binary floats
        // printed "Total: 0.5000000000000001" on a real customer invoice, so every quantity
        // shown is passed through tidyQty: round at 3 dp, then drop the trailing zeros so
        // 0.5 stays "0.5" and 14 stays "14".
        function tidyQty(n) { return String(+((Number(n) || 0).toFixed(3))); }

        // Settings → POS Setting → "Print the barcode under the product name".
        var showItemBarcode = !!inv.showItemBarcode;

        // LC template print — delivery block + per-line Chalan/Truck/Driver (js/invoice-lc-print.js).
        var lcp = window.bbLcPrint;
        if (lcp) lcp.apply(inv);

        var tbody = el('printItemsBody');
        var totalQty = 0, totalFree = 0;
        tbody.innerHTML = (inv.items || []).map(function (item, idx) {
            totalQty += item.quantity;
            totalFree += (item.freeQuantity || 0);
            // Box = pcs / pieces-per-box (blank when the product has no box size).
            var boxDisp = item.piecesPerBox > 0 ? (+(item.quantity / item.piecesPerBox).toFixed(2)) : '';
            return '<tr>'
                 + '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + (idx + 1) + '</td>'
                 + '<td style="border: 1px solid #000; padding: 3px 6px;">' + item.productName
                 + (lcp ? lcp.brand(inv, item) : '')
                 + (showItemBarcode && (item.barcode || item.productCode)
                        ? '<div style="font-size: 10px; color: #444;">' + (item.barcode || item.productCode) + '</div>'
                        : '')
                 + '</td>'
                 + (lcp ? lcp.cells(inv, idx) : '')
                 + (opts.showBox ? '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + boxDisp + '</td>' : '')
                 + '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + tidyQty(item.quantity) + '</td>'
                 + (opts.showFree ? '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + tidyQty(item.freeQuantity || 0) + '</td>' : '')
                 + '<td class="chalan-hide-col" style="border: 1px solid #000; padding: 3px 6px; text-align: right;">' + item.unitPrice.toFixed(2) + '</td>'
                 + '<td class="chalan-hide-col" style="border: 1px solid #000; padding: 3px 6px; text-align: right;">' + item.totalPrice.toFixed(2) + '</td>'
                 + '</tr>';
        }).join('');

        // Total row — label spans SN + Name (+ Box when shown) so totals land under Qty/Free.
        tbody.innerHTML += '<tr style="font-weight: bold; background: #f0f0f0;">'
            + '<td style="border: 1px solid #000; padding: 3px 6px;" colspan="' + ((opts.showBox ? 3 : 2) + (lcp ? lcp.span(inv) : 0)) + '" align="right">Total:</td>'
            + '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + tidyQty(totalQty) + '</td>'
            + (opts.showFree ? '<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">' + tidyQty(totalFree) + '</td>' : '')
            + '<td class="chalan-hide-col" style="border: 1px solid #000; padding: 3px 6px;"></td>'
            + '<td class="chalan-hide-col" style="border: 1px solid #000; padding: 3px 6px; text-align: right;">' + (inv.subTotal || 0).toFixed(2) + '</td>'
            + '</tr>';

        setText('printInWord', numberToWords(inv.grandTotal || 0));
        setText('printSubtotal', (inv.subTotal || 0).toFixed(2));
        if (opts.overallDiscount) setText('printDiscount', (inv.discountAmount || 0).toFixed(2));

        var charges = el('printChargesRows');
        if (charges) {
            charges.innerHTML = '';
            (inv.charges || []).forEach(function (ch) {
                charges.innerHTML += '<tr><td style="padding: 2px 8px; text-align: right;">' + ch.chargeName
                                   + ':</td><td style="padding: 2px 8px; text-align: right;">' + (ch.isDeduction ? '−' : '') + ch.amount.toFixed(2) + '</td></tr>';
            });
        }

        setText('printGrandTotal', (inv.grandTotal || 0).toFixed(2));

        // Cash tendered / change. `tendered` is what the cashier typed into Now Pay for
        // THIS sale — it is not part of the saved invoice (the server clamps PaidAmount
        // to the grand total), so it is only ever known on the receipt printed straight
        // after the sale. Anything else leaves both rows hidden.
        var change = (tendered == null) ? 0 : (tendered - (inv.grandTotal || 0));
        var recRow = el('printReceivedRow'), retRow = el('printReturnRow');
        if (recRow) recRow.style.display = change > 0 ? '' : 'none';
        if (retRow) retRow.style.display = change > 0 ? '' : 'none';
        if (change > 0) {
            setText('printReceived', tendered.toFixed(2));
            setText('printReturn', change.toFixed(2));
        }

        var dueLeft = inv.dueAmount || 0;
        var dueRow = el('printDueRow');
        if (dueRow) dueRow.style.display = dueLeft > 0 ? '' : 'none';
        if (dueLeft > 0) setText('printDueTotal', dueLeft.toFixed(2));
        setText('printPaid', (inv.paidAmount || 0).toFixed(2));
        setText('printDue', (inv.dueAmount || 0).toFixed(2));
        setText('printPrevBalance', (inv.previousBalance || 0).toFixed(2));
        setText('printPresBalance', (inv.presentBalance || 0).toFixed(2));
        setText('printPreparedBy', inv.preparedBy || '');
        setText('printPreparedByChalan', inv.preparedBy || '');
    }

    // reopened = shown from the "Last Invoice" button rather than a fresh save.
    // tenderedAmount = the cash the customer handed over, when the caller knows it.
    function open(invoiceUuid, reopened, tenderedAmount) {
        if (!invoiceUuid || !modal()) return;
        tendered = (typeof tenderedAmount === 'number' && isFinite(tenderedAmount)) ? tenderedAmount : null;
        lastUuid = invoiceUuid;
        fetch('/Sales/POS/GetInvoiceForPrint?id=' + invoiceUuid)
            .then(function (r) { return r.json(); })
            .then(function (inv) {
                fill(inv);
                var title = el('invoicePreviewTitle');
                if (title) {
                    title.innerHTML = reopened
                        ? '<i class="bi bi-receipt"></i> Last Invoice'
                        : '<i class="bi bi-check-circle-fill"></i> Sale Completed';
                }
                var copies = el('printCopies');
                if (copies) copies.value = '1';
                modal().style.display = 'flex';
                // Focus inside the preview so the very next Enter prints even when the
                // cashier's cursor was still in a sale-form field when the sale posted.
                setTimeout(function () {
                    if (copies) { copies.focus(); copies.select(); }
                    else { var m = modal(); if (m) m.focus(); }
                }, 30);

                // Re-opening an old invoice must never re-send its SMS — only a fresh save does.
                var smsRow = el('invoicePreviewSms');
                if (smsRow) smsRow.style.display = reopened ? 'none' : 'flex';
                if (opts.smsEnabled && !reopened) {
                    var phone = inv.customerPhone || '';
                    setText('smsPhone', phone ? 'To: ' + phone : 'No phone number');
                    var status = el('smsStatus');
                    if (status) { status.textContent = ''; status.style.color = ''; }
                    var manual = el('manualSmsBtn');
                    if (manual) manual.style.display = 'none';

                    var autoSms = el('autoSmsCheckbox');
                    if (autoSms && autoSms.checked && phone) sendSms(invoiceUuid, phone);
                    else if (autoSms && !autoSms.checked) { if (manual) manual.style.display = 'inline-block'; }
                    else if (status) { status.textContent = 'No phone number'; status.style.color = '#dc2626'; }
                }
            });
    }

    // "Last Invoice" button: re-open the newest saved invoice in the same preview.
    // Asks the server rather than reusing lastUuid, so it still works on a fresh page
    // load and reflects a sale saved at another till in this outlet.
    function openLast() {
        return fetch('/Sales/POS/LastInvoice')
            .then(function (r) { return r.json(); })
            .then(function (res) {
                if (!res || !res.success || !res.uuid) {
                    if (window.axToast) axToast((res && res.message) || 'No invoice found', 'warning');
                    return;
                }
                open(res.uuid, true);
            })
            .catch(function () {
                if (window.axToast) axToast('Could not load the last invoice', 'error');
            });
    }

    // Copies box is only rendered for the Enter-to-save flow; everyone else prints once.
    function copyCount() {
        var box = el('printCopies');
        if (!box) return 1;
        var n = parseInt(box.value, 10);
        if (isNaN(n) || n < 1) n = 1;
        if (n > 10) n = 10;
        return n;
    }

    function printNTimes(n) {
        (function go() {
            window.print();
            n--;
            if (n > 0) setTimeout(go, 300);
        })();
    }

    function printInvoice() { printNTimes(copyCount()); }

    function printChalan() {
        var content = el('invoicePrintContent');
        var title = el('printDocTitle');
        if (title) title.textContent = 'Chalan';
        if (content) content.classList.add('chalan-mode');
        printNTimes(copyCount());
        if (title) title.textContent = 'Invoice';
        if (content) content.classList.remove('chalan-mode');
    }

    function openInvoicePage() {
        if (lastUuid) window.open('/Sales/Invoices/View/' + lastUuid, '_blank');
    }

    function close() {
        var m = modal();
        if (m) m.style.display = 'none';
        // Back to the sale form, cursor where the next scan goes.
        if (opts.focusAfterClose) {
            var target = document.querySelector(opts.focusAfterClose);
            if (target) target.focus();
        }
    }

    function sendSms(invoiceUuid, phone) {
        var statusEl = el('smsStatus');
        var manualBtn = el('manualSmsBtn');
        if (statusEl) { statusEl.textContent = 'Sending SMS...'; statusEl.style.color = '#3b82f6'; }
        if (manualBtn) manualBtn.style.display = 'none';

        fetch('/Sales/POS/SendSms', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invoiceUuid: invoiceUuid, phone: phone })
        })
        .then(function (r) { return r.json(); })
        .then(function (result) {
            if (!statusEl) return;
            statusEl.textContent = result.message;
            statusEl.style.color = result.success ? '#16a34a' : '#dc2626';
            if (!result.success && manualBtn) manualBtn.style.display = 'inline-block';
        })
        .catch(function () {
            if (statusEl) { statusEl.textContent = 'SMS sending failed'; statusEl.style.color = '#dc2626'; }
            if (manualBtn) manualBtn.style.display = 'inline-block';
        });
    }

    function sendSmsManually() {
        if (!lastUuid) return;
        var phone = ((el('smsPhone') || {}).textContent || '').replace('To: ', '').trim();
        if (!phone || phone === 'No phone number') {
            if (window.axToast) axToast('No phone number available for this customer', 'warning');
            return;
        }
        sendSms(lastUuid, phone);
    }

    function init(options) {
        Object.keys(options || {}).forEach(function (k) { opts[k] = options[k]; });

        // The partial's markup uses inline onclick handlers, so expose the plain names
        // too — but only from init(), so merely loading this file on some other page
        // can never shadow that page's own printInvoice()/closeInvoiceModal().
        window.printInvoice = printInvoice;
        window.printChalan = printChalan;
        window.openInvoicePage = openInvoicePage;
        window.closeInvoiceModal = close;
        window.sendSmsManually = sendSmsManually;

        // Enter prints, Esc goes back to the sale form. Bound once, and only ever
        // active while the preview is actually up, so it can never swallow the
        // sale form's own Enter handling.
        document.addEventListener('keydown', function (e) {
            if (!isOpen()) return;
            var key = (e.key || '').toLowerCase();
            if (key === 'enter') { e.preventDefault(); printInvoice(); }
            else if (key === 'escape') { e.preventDefault(); close(); }
        });
    }

    return {
        init: init,
        open: open,
        openLast: openLast,
        close: close,
        print: printInvoice,
        printChalan: printChalan,
        isOpen: isOpen,
        lastUuid: function () { return lastUuid; }
    };
})();
