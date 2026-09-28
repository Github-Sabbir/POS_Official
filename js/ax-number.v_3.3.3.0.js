// window.axCompact — short-hand number formatting for large counts (AI tokens
// above all): 12000 → "12k", 2000000 → "2m", 3000000000 → "3b".
//
// Mirrors Services/NumberFormat.cs (AxNumber.Compact) exactly, so a figure
// rendered by Razor and the same figure repainted here never disagree. Change
// one, change the other.
//
// Loaded from both layouts before the page body, so any inline script — and any
// Syncfusion valueAccessor, which runs during grid render — can call it.
(function () {
    'use strict';

    var SCALES = [
        [1e12, 't'],
        [1e9,  'b'],
        [1e6,  'm'],
        [1e3,  'k']
    ];

    function trim(n, decimals) {
        // toFixed, then strip trailing zeros: 12.00 → "12", 1.50 → "1.5".
        // Only inside the fraction — "120".replace(/0+$/) would give "12".
        var s = n.toFixed(decimals);
        return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, '');
    }

    window.axCompact = function (value) {
        var n = Number(value);
        if (!isFinite(n)) return '0';

        var sign = n < 0 ? '-' : '';
        var abs = Math.abs(n);

        if (abs < 1000) return sign + String(Math.round(abs));

        for (var i = 0; i < SCALES.length; i++) {
            var unit = SCALES[i][0], suffix = SCALES[i][1];
            if (abs < unit) continue;

            var scaled = abs / unit;
            // Two significant decimals at the bottom of a band, none at the top:
            // 9.97m, 12.3k, 847k — always 3–4 characters of number.
            var decimals = scaled >= 100 ? 0 : (scaled >= 10 ? 1 : 2);

            // 999,950 would render as "1000k" — promote it to the next band.
            if (Number(scaled.toFixed(decimals)) >= 1000 && i > 0) {
                return sign + trim(abs / SCALES[i - 1][0], 2) + SCALES[i - 1][1];
            }
            return sign + trim(scaled, decimals) + suffix;
        }

        return sign + Math.round(abs).toLocaleString();
    };

    // The exact figure, for the title/tooltip beside a compact one.
    window.axExact = function (value) {
        var n = Number(value);
        return isFinite(n) ? Math.round(n).toLocaleString() : '0';
    };

    // Drop-in for a Syncfusion grid column: replaces  format: 'N0'  with
    //   valueAccessor: axCompactCell
    // Sorting, filtering and grouping keep working on the raw number.
    window.axCompactCell = function (field, data) {
        return window.axCompact(data ? data[field] : 0);
    };
})();
