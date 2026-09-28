// LC-template invoice print — shared by every page that prints a sales invoice from
// /Sales/POS/GetInvoiceForPrint (POS preview partial, Invoices list, Invoice view).
//
// The server sends `lc` ONLY when the company's POS template is LC (built-in or a custom
// template based on it). Then the print gains a delivery block (Delivery by / site, EMT,
// L/C, Warehouse) and Chalan / Truck No / Driver Mobile on every line, and the brand under
// the product name. With `lc` null every function here is a no-op, so any other template
// prints exactly as before. The page supplies the markup: #printLcBlock and three
// <th class="lc-col"> after "Name of Item"; the .lc-col / #printLcBlock CSS is in _Layout.
(function () {
    function esc(v) {
        return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    var cell = 'border: 1px solid #000; padding: 3px 6px;';

    window.bbLcPrint = {
        // Switches the print into (or out of) LC mode and fills the delivery block.
        apply: function (inv) {
            var lc = inv && inv.lc;
            var content = document.getElementById('invoicePrintContent');
            if (content) content.classList.toggle('lc-mode', !!lc);
            var block = document.getElementById('printLcBlock');
            if (!block) return;
            block.innerHTML = !lc ? '' : [
                ['Delivery by', lc.deliveryBy], ['Delivery site', lc.deliverySite],
                ['EMT', lc.emt], ['L/C', lc.lc], ['Warehouse', lc.warehouse]
            ].filter(function (f) { return f[1] && String(f[1]).trim(); })
             .map(function (f) { return '<div><strong>' + f[0] + ' :</strong> ' + esc(f[1]) + '</div>'; })
             .join('');
            block.style.display = block.innerHTML ? 'grid' : 'none';
        },
        // Brand line under the product name (skipped when it only repeats the name).
        brand: function (inv, item) {
            if (!inv || !inv.lc || !item) return '';
            var b = String(item.brand || '').trim();
            if (!b || b.toLowerCase() === String(item.productName || '').trim().toLowerCase()) return '';
            return '<div style="font-size: 10px; color: #444;">' + esc(b) + '</div>';
        },
        // The three delivery cells of line `idx`.
        cells: function (inv, idx) {
            if (!inv || !inv.lc) return '';
            var l = (inv.lc.lines || [])[idx] || {};
            return '<td class="lc-col" style="' + cell + '">' + esc(l.chalanNo) + '</td>'
                 + '<td class="lc-col" style="' + cell + '">' + esc(l.truckNo) + '</td>'
                 + '<td class="lc-col" style="' + cell + '">' + esc(l.driverMobile) + '</td>';
        },
        // Extra columns the Total row's label must span.
        span: function (inv) { return inv && inv.lc ? 3 : 0; }
    };
})();
