/*
 * POS "one sale = one invoice" guard — shared by every POS template
 * (Index / IndexDept / IndexTile).
 *
 * Why: completeSale() is reachable from the Complete Sale button, Enter in the
 * paid box and Ctrl+S, and the cart is only cleared when the server answers.
 * A second press inside that ~1-2 s window posted the SAME cart again and the
 * server saved it as a second invoice (Nanking INV-002314/002315, 2026-09-23:
 * 204 such pairs in 23 days). Two layers stop it:
 *   1. busy flag + disabled button while a save is in flight (this file);
 *   2. a per-sale clientSaleId the server remembers — a repeat of the same id
 *      returns the invoice already saved instead of writing another
 *      (POSController.CreateInvoice). The id survives a failed attempt, so a
 *      retry after a network error can never double-bill either; it is only
 *      renewed once a sale is actually saved.
 *
 * Host usage:
 *     if (bbPosSale.busy()) return;                 // top of completeSale()
 *     if (!bbPosSale.begin(btn)) return;            // in postSale(), before fetch
 *     data.clientSaleId = bbPosSale.id();
 *     fetch(...).then(... on success: bbPosSale.saved(); ...)
 *               .finally(bbPosSale.end)  (or call end() in every branch)
 */
window.bbPosSale = (function () {
    var busy = false;
    var saleId = null;
    var btn = null, btnHtml = null;

    function newId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        // Older browsers: RFC4122 v4 from getRandomValues (or Math.random as a last resort).
        var b = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
        else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
        b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
        var h = Array.prototype.map.call(b, function (x) { return (x + 0x100).toString(16).slice(1); }).join('');
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
    }

    function begin(button) {
        if (busy) return false;
        busy = true;
        btn = button || null;
        if (btn) {
            btnHtml = btn.innerHTML;
            btn.disabled = true;
            btn.style.opacity = '0.65';
            btn.style.cursor = 'wait';
            btn.innerHTML = '<i class="bi bi-hourglass-split"></i> Saving…';
        }
        return true;
    }

    function end() {
        busy = false;
        if (btn) {
            btn.disabled = false;
            btn.style.opacity = '';
            btn.style.cursor = '';
            if (btnHtml !== null) btn.innerHTML = btnHtml;
        }
        btn = null; btnHtml = null;
    }

    return {
        busy: function () { return busy; },
        begin: begin,
        end: end,
        id: function () { if (!saleId) saleId = newId(); return saleId; },
        saved: function () { saleId = null; }
    };
})();
