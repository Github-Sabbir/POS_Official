/* ------------------------------------------------------------------------
   BinBook Axiom — shared supplier picker.

   One searchable supplier field for every purchase screen (GRN, Purchase
   Orders, Supplier Payments): searches name / code / phone / contact /
   email / address / group / tax # / NID, and shows the full supplier
   identity in the row — code, contact, phone, address, group and live
   payable — so the buyer can tell two similarly named parties apart
   without leaving the form.

   Usage:
       var picker = BBSupplierPicker.mount({
           input:   '#supplierSearch',      // the visible text box
           hidden:  '#supplierSelect',      // hidden input that carries the uuid
           results: '#supplierResults',     // empty div, positioned by the view
           data:    allSuppliers,           // array from the server
           onSelect: function (s) { ... },  // fired after a pick
           onClear:  function () { ... },
           onAddNew: openSupplierModal      // optional footer action
       });

   The server may serialise keys in either casing (uuid/Uuid,
   supplierName/name, currentBalance/balance ...) — normalise() copes.
   Styles live in /css/bb-supplier-picker.css.
   ------------------------------------------------------------------------ */
(function (window, document) {
    'use strict';

    var RENDER_CAP = 80;      // rows painted at once; the rest wait for a narrower search
    // Suppliers imported from older books carry placeholders like "0" or "-" in
    // phone/address. Showing them is worse than showing nothing.
    var JUNK = ['', '0', '00', '-', '--', '.', 'n/a', 'na', 'null', 'none', '0.00'];

    function el(ref) { return typeof ref === 'string' ? document.querySelector(ref) : ref; }

    function clean(v) {
        var s = (v == null ? '' : String(v)).trim();
        return JUNK.indexOf(s.toLowerCase()) >= 0 ? '' : s;
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function money(v) {
        return Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    // stable pastel per name, so the same supplier keeps the same avatar colour
    function hue(s) {
        var h = 0, str = String(s || '');
        for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
        return h;
    }

    function initials(name) {
        var parts = String(name || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
        if (!parts[0]) return '?';
        return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
    }

    function pick(o) {
        for (var i = 1; i < arguments.length; i++) {
            var k = arguments[i];
            if (o[k] !== undefined && o[k] !== null) return o[k];
        }
        return '';
    }

    function normalise(raw) {
        var s = {
            uuid: String(pick(raw, 'uuid', 'Uuid', 'supplierUuid', 'SupplierUuid') || ''),
            name: clean(pick(raw, 'name', 'supplierName', 'SupplierName')),
            code: clean(pick(raw, 'code', 'supplierCode', 'SupplierCode')),
            contact: clean(pick(raw, 'contact', 'contactPerson', 'ContactPerson')),
            phone: clean(pick(raw, 'phone', 'Phone')),
            email: clean(pick(raw, 'email', 'Email')),
            address: clean(pick(raw, 'address', 'Address')),
            group: clean(pick(raw, 'group', 'groupName', 'GroupName')),
            taxNumber: clean(pick(raw, 'taxNumber', 'TaxNumber')),
            nationalId: clean(pick(raw, 'nationalId', 'NationalId')),
            serial: pick(raw, 'serial', 'id', 'Id'),
            creditLimit: Number(pick(raw, 'creditLimit', 'CreditLimit') || 0),
            paymentTermDays: Number(pick(raw, 'paymentTermDays', 'PaymentTermDays') || 0),
            balance: Number(pick(raw, 'balance', 'currentBalance', 'CurrentBalance') || 0),
            raw: raw
        };
        s.hay = [s.name, s.code, s.phone, s.contact, s.email, s.address,
                 s.group, s.taxNumber, s.nationalId, s.serial].join(' ').toLowerCase();
        return s;
    }

    // every token must appear somewhere; rank by where the best one landed
    function score(s, tokens) {
        var total = 0;
        for (var i = 0; i < tokens.length; i++) {
            var t = tokens[i];
            if (s.hay.indexOf(t) < 0) return -1;
            var name = s.name.toLowerCase();
            if (name.indexOf(t) === 0) total += 0;
            else if (name.indexOf(' ' + t) > 0) total += 1;
            else if (name.indexOf(t) > 0) total += 2;
            else if (s.code.toLowerCase().indexOf(t) >= 0) total += 3;
            else if (s.phone.toLowerCase().indexOf(t) >= 0) total += 4;
            else total += 5;
        }
        return total;
    }

    // Matches are found on the RAW text and each slice is escaped on its way out.
    // Highlighting escaped text instead would let a token land inside an entity —
    // searching "a" in "KHAN FOODS & BEVERAGE" cut "&amp;" into "&<mark>a</mark>mp;",
    // which the browser then printed literally as "&amp;".
    function highlight(text, tokens) {
        var raw = String(text == null ? '' : text);
        if (!tokens.length) return esc(raw);

        var lower = raw.toLowerCase();
        var hits = [];
        tokens.forEach(function (t) {
            if (!t) return;
            var needle = t.toLowerCase(), at = lower.indexOf(needle);
            while (at >= 0) {
                hits.push([at, at + needle.length]);
                at = lower.indexOf(needle, at + needle.length);
            }
        });
        if (!hits.length) return esc(raw);

        hits.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
        var merged = [];
        hits.forEach(function (h) {
            var last = merged[merged.length - 1];
            if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
            else merged.push([h[0], h[1]]);
        });

        var out = '', pos = 0;
        merged.forEach(function (m) {
            out += esc(raw.slice(pos, m[0])) + '<mark>' + esc(raw.slice(m[0], m[1])) + '</mark>';
            pos = m[1];
        });
        return out + esc(raw.slice(pos));
    }

    function metaBit(icon, text, tokens) {
        return '<span class="bbsp-m"><i class="bi bi-' + icon + '"></i><span>' + highlight(text, tokens) + '</span></span>';
    }

    function rowHtml(s, tokens, currency) {
        var bits = [];
        if (s.contact) bits.push(metaBit('person', s.contact, tokens));
        if (s.phone) bits.push(metaBit('telephone', s.phone, tokens));
        if (s.address) bits.push(metaBit('geo-alt', s.address, tokens));
        if (s.email) bits.push(metaBit('envelope', s.email, tokens));
        // identity numbers only surface when they are what the user typed
        if (s.taxNumber && tokens.some(function (t) { return s.taxNumber.toLowerCase().indexOf(t) >= 0; }))
            bits.push(metaBit('receipt', 'TAX ' + s.taxNumber, tokens));
        if (s.nationalId && tokens.some(function (t) { return s.nationalId.toLowerCase().indexOf(t) >= 0; }))
            bits.push(metaBit('person-vcard', 'NID ' + s.nationalId, tokens));
        if (!bits.length) bits.push('<span class="bbsp-m bbsp-m-empty">no contact details on file</span>');

        var right = '';
        if (s.group) right += '<span class="bbsp-badge" style="--gh:' + hue(s.group) + '">' + highlight(s.group, tokens) + '</span>';
        if (Math.abs(s.balance) > 0.004) {
            right += s.balance > 0
                ? '<span class="bbsp-bal bbsp-bal-due">' + currency + money(s.balance) + '<small>payable</small></span>'
                : '<span class="bbsp-bal bbsp-bal-advance">' + currency + money(Math.abs(s.balance)) + '<small>advance</small></span>';
        }

        return '<div class="bbsp-row" role="option" data-uuid="' + esc(s.uuid) + '">'
             +   '<span class="bbsp-av" style="--h:' + hue(s.name || s.code) + '">' + esc(initials(s.name)) + '</span>'
             +   '<span class="bbsp-main">'
             +     '<span class="bbsp-name">' + highlight(s.name || '(unnamed)', tokens)
             +       (s.code ? '<span class="bbsp-code">' + highlight(s.code, tokens) + '</span>' : '')
             +     '</span>'
             +     '<span class="bbsp-meta">' + bits.join('') + '</span>'
             +   '</span>'
             +   '<span class="bbsp-right">' + right + '</span>'
             + '</div>';
    }

    function mount(opts) {
        var input = el(opts.input);
        var hidden = el(opts.hidden);
        var pop = el(opts.results);
        if (!input || !pop) return null;

        var currency = opts.currency || '৳';
        var noun = opts.noun || 'suppliers';
        var data = (opts.data || []).map(normalise);
        var view = [];           // rows currently painted
        var active = -1;
        var selected = null;

        // --- decorate the field ------------------------------------------
        var field = input.parentNode;
        if (!field || !field.classList.contains('bbsp-field')) {
            field = document.createElement('span');
            field.className = 'bbsp-field';
            input.parentNode.insertBefore(field, input);
            field.appendChild(input);
        }
        var icon = document.createElement('i');
        icon.className = 'bi bi-search bbsp-ic';
        field.appendChild(icon);

        var clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'bbsp-clear';
        clearBtn.title = 'Clear';
        clearBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
        field.appendChild(clearBtn);

        pop.classList.add('bbsp-pop');
        pop.setAttribute('role', 'listbox');
        // the views used to style this div inline; the stylesheet owns it now
        ['background', 'border', 'borderRadius', 'boxShadow', 'maxHeight', 'overflowY', 'padding'].forEach(function (p) {
            pop.style[p] = '';
        });

        function setPickedLook(on) {
            field.classList.toggle('is-picked', !!on);
            icon.className = on ? 'bi bi-check-circle-fill bbsp-ic' : 'bi bi-search bbsp-ic';
        }

        function syncDirty() {
            field.classList.toggle('is-dirty', !!input.value);
        }

        // --- rendering ----------------------------------------------------
        function render(term) {
            var q = (term || '').trim().toLowerCase();
            var tokens = q ? q.split(/\s+/) : [];

            if (!tokens.length) {
                view = data.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
            } else {
                view = data.map(function (s) { return { s: s, k: score(s, tokens) }; })
                           .filter(function (x) { return x.k >= 0; })
                           .sort(function (a, b) { return a.k - b.k || a.s.name.localeCompare(b.s.name); })
                           .map(function (x) { return x.s; });
            }

            var shown = view.slice(0, RENDER_CAP);
            var addBtn = opts.onAddNew
                ? '<button type="button" class="bbsp-add" data-bbsp-add><i class="bi bi-plus-lg"></i> Add new supplier</button>'
                : '';

            if (!view.length) {
                pop.innerHTML = '<div class="bbsp-empty"><i class="bi bi-search"></i>'
                              + 'No supplier matches <b>' + esc(term) + '</b>'
                              + '<div style="font-size:11.5px;margin-top:4px;">Try a phone number, code or part of the address.</div>'
                              + '</div>'
                              + (addBtn ? '<div class="bbsp-foot"><span>Not on the list yet?</span>' + addBtn + '</div>' : '');
                view = [];
                active = -1;
                return;
            }

            pop.innerHTML =
                '<div class="bbsp-head">'
              +   '<span><b>' + shown.length + '</b>' + (view.length > shown.length ? ' of ' + view.length : '')
              +     ' ' + noun + (tokens.length ? ' matched' : '') + '</span>'
              +   '<span class="bbsp-keys"><kbd>&#8593;</kbd><kbd>&#8595;</kbd> move <kbd>&#8629;</kbd> select <kbd>esc</kbd> close</span>'
              + '</div>'
              + '<div class="bbsp-list">' + shown.map(function (s) { return rowHtml(s, tokens, currency); }).join('') + '</div>'
              + '<div class="bbsp-foot">'
              +   '<span>' + (view.length > shown.length
                    ? 'Showing the first ' + shown.length + ' — keep typing to narrow it down.'
                    : 'Search by name, code, phone, contact, email, address, group, tax # or NID.') + '</span>'
              +   addBtn
              + '</div>';

            view = shown;
            setActive(tokens.length ? 0 : -1);
        }

        function setActive(i) {
            var rows = pop.querySelectorAll('.bbsp-row');
            if (active >= 0 && rows[active]) rows[active].classList.remove('is-active');
            active = i;
            if (active >= 0 && rows[active]) {
                rows[active].classList.add('is-active');
                rows[active].scrollIntoView({ block: 'nearest' });
            }
        }

        function open(term) {
            render(term === undefined ? input.value : term);
            pop.classList.add('is-open');
            pop.style.display = 'block';
            keepInViewport();
        }

        // the panel is wider than its field, so pull it back when it would
        // run off the right edge (narrow window, field near the edge)
        function keepInViewport() {
            pop.style.left = '0px';
            var over = pop.getBoundingClientRect().right - (window.innerWidth - 14);
            if (over > 0) pop.style.left = (-Math.round(over)) + 'px';
        }

        function close() {
            pop.classList.remove('is-open');
            pop.style.display = 'none';
            active = -1;
        }

        function select(uuid, silent) {
            var s = data.find(function (x) { return x.uuid === String(uuid); });
            if (!s) return null;
            selected = s;
            if (hidden) hidden.value = s.uuid;
            input.value = s.name;
            setPickedLook(true);
            syncDirty();
            close();
            if (!silent && opts.onSelect) opts.onSelect(s);
            return s;
        }

        function clear(silent) {
            selected = null;
            if (hidden) hidden.value = '';
            input.value = '';
            setPickedLook(false);
            syncDirty();
            close();
            if (!silent && opts.onClear) opts.onClear();
        }

        // --- events -------------------------------------------------------
        input.addEventListener('input', function () {
            if (selected) { selected = null; if (hidden) hidden.value = ''; setPickedLook(false); if (opts.onClear) opts.onClear(); }
            syncDirty();
            open(input.value);
        });

        input.addEventListener('focus', function () { input.select(); open(input.value); });

        input.addEventListener('keydown', function (e) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (pop.style.display !== 'block') { open(input.value); return; }
                if (!view.length) return;
                var next = active + (e.key === 'ArrowDown' ? 1 : -1);
                if (next < 0) next = view.length - 1;
                if (next >= view.length) next = 0;
                setActive(next);
            } else if (e.key === 'Enter') {
                if (pop.style.display === 'block' && active >= 0 && view[active]) {
                    e.preventDefault();
                    select(view[active].uuid);
                }
            } else if (e.key === 'Escape') {
                if (pop.style.display === 'block') { e.stopPropagation(); close(); }
            } else if (e.key === 'Tab') {
                close();
            }
        });

        pop.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep focus in the box

        pop.addEventListener('click', function (e) {
            if (e.target.closest('[data-bbsp-add]')) { close(); if (opts.onAddNew) opts.onAddNew(); return; }
            var row = e.target.closest('.bbsp-row');
            if (row) select(row.dataset.uuid);
        });

        pop.addEventListener('mousemove', function (e) {
            var row = e.target.closest('.bbsp-row');
            if (!row) return;
            var rows = Array.prototype.slice.call(pop.querySelectorAll('.bbsp-row'));
            var i = rows.indexOf(row);
            if (i >= 0 && i !== active) setActive(i);
        });

        clearBtn.addEventListener('click', function () { clear(); input.focus(); });

        document.addEventListener('click', function (e) {
            if (!field.contains(e.target) && !pop.contains(e.target)) close();
        });

        // --- initial state -------------------------------------------------
        if (hidden && hidden.value) select(hidden.value, true);
        else syncDirty();

        return {
            get selected() { return selected; },
            get data() { return data; },
            open: open,
            close: close,
            select: select,
            clear: clear,
            /* replace the whole list (e.g. after a quick-create) */
            setData: function (list) { data = (list || []).map(normalise); },
            add: function (raw) { var s = normalise(raw); data.push(s); return s; }
        };
    }

    window.BBSupplierPicker = { mount: mount, normalise: normalise, money: money };
})(window, document);
